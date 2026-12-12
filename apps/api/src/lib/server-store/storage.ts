/**
 * server-store 子模块：磁盘读写、内存缓存与损坏文件保护性备份。
 *
 * 依赖方向：`./types`、`./defaults`（不引用 `./crypto`、`./sessions`、`./views`）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ServerStoreData } from './types';
import { createDefaultStore, normalizeStore, todayDateStr } from './defaults';

function getDataDir(): string {
  return process.env.LIBRETV_DATA_DIR?.trim() || path.join(process.cwd(), 'data');
}

function getStorePath(): string {
  return path.join(getDataDir(), 'libretv-store.json');
}

let cachedPath: string | null = null;
let cachedStore: ServerStoreData | null = null;

/** 测试用：清空内存缓存，确保切换 LIBRETV_DATA_DIR 后重新读取 */
export function resetServerStoreCache(): void {
  cachedPath = null;
  cachedStore = null;
}

/**
 * 损坏 store 文件的保护性备份：把原始字节完整复制一份后再返回默认配置。
 * 备份失败（磁盘满 / 只读 / 权限异常）时直接抛出，阻止调用方继续走到写盘分支——
 * 否则下一次 writeServerStore 会用默认配置静默覆盖掉那份可能还能人工抢救的数据。
 */
export function backupCorruptStore(filePath: string, cause: unknown): void {
  const backupPath = `${filePath}.corrupt.${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
  console.error(
    `[server-store] 配置文件解析失败，已停止使用并尝试备份：${filePath} → ${backupPath}`,
    cause instanceof Error ? cause.message : cause
  );
  try {
    // copyFileSync 逐字节复制，不经 JSON 解析，损坏内容原样留存便于人工恢复
    fs.copyFileSync(filePath, backupPath);
  } catch (err) {
    console.error(
      `[server-store] 损坏文件备份失败，已中止读取以避免后续写盘覆盖原始数据：${filePath}`,
      err instanceof Error ? err.message : err
    );
    throw err instanceof Error ? err : new Error('配置文件损坏且备份失败');
  }
  console.error(`[server-store] 已备份损坏配置到 ${backupPath}，本次以默认配置继续运行`);
}

export function readServerStore(): ServerStoreData {
  const filePath = getStorePath();
  if (cachedStore && cachedPath === filePath) {
    // 若跨天则重置每日用量统计
    if (cachedStore.aiUsage.date !== todayDateStr()) {
      cachedStore.aiUsage = { date: todayDateStr(), totalCalls: 0, totalTokens: 0, byUser: {} };
    }
    return cachedStore;
  }

  let loaded: ServerStoreData;
  if (fs.existsSync(filePath)) {
    // 文件存在时不能再让「解析失败」和「文件不存在」共用同一个 catch：
    // 那会把损坏文件静默当成空配置，下一次写盘就把用户数据整份覆盖掉。
    let text: string;
    try {
      text = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      // 读不动（权限 / 占用）也属于「有文件但取不到内容」，一律按损坏处理并抛出
      backupCorruptStore(filePath, err);
      throw err instanceof Error ? err : new Error('配置文件读取失败');
    }
    let parsed: unknown;
    let parseOk = true;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      parseOk = false;
      backupCorruptStore(filePath, err);
    }
    if (parseOk) {
      // 顶层必须是普通对象：null / 数组 / 字符串 / 数字 / 布尔都视为损坏，
      // 否则 normalizeStore 会把它们当空表补齐，等于静默丢数据
      const isPlainObject =
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
      if (isPlainObject) {
        loaded = normalizeStore(parsed as Partial<ServerStoreData>);
      } else {
        backupCorruptStore(filePath, new TypeError('配置文件顶层不是普通对象'));
        loaded = createDefaultStore();
      }
    } else {
      loaded = createDefaultStore();
    }
  } else {
    loaded = createDefaultStore();
  }

  cachedPath = filePath;
  cachedStore = loaded;
  return loaded;
}

export function writeServerStore(next: ServerStoreData): void {
  const filePath = getStorePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  // 同一进程内的多次落盘可能落在同一毫秒（bulk 导入、并发的多个 updateServerStore），
  // 只用 pid + 时间戳会撞名：后写入者覆盖前者的临时文件，rename 时内容还会串。
  // 补一枚 randomUUID 让每次落盘的临时文件名唯一。
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    // 失败路径上不留下垃圾 .tmp：先尽力清理，再把原始错误抛给调用方
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* 清理失败不覆盖原始错误 */
    }
    throw err;
  }
  cachedPath = filePath;
  cachedStore = next;
}

/**
 * 读取→修改→原子落盘。
 * - 注意：updater 必须原地修改 draft；返回值仅作为 result 透传，
 *   绝不会覆盖 store，切勿以不可变风格返回新对象；
 * - 深拷贝改用 structuredClone：旧实现 JSON.parse(JSON.stringify()) 在 store
 *   变大（888 条源 + 会话 + 同步数据）时是纯 CPU 的整树序列化，明显拖慢接口响应；
 * - 变更判定改用 isDeepStrictEqual：旧实现对 cloned / current 各做一次整库
 *   JSON.stringify 再比字符串，等于每次更新在内存里多构造两份全量 JSON 文本
 *   （且每份都要完整走一遍序列化）。isDeepStrictEqual 递归比较到第一处差异即
 *   短路返回，纯读取型 updater 也只做一次结构遍历，不再产生任何大字符串；
 * - 修改后若数据与修改前完全相同（纯读取型 updater），跳过同步写盘，
 *   避免每次请求都重写整个 libretv-store.json。
 */
export function updateServerStore<T = ServerStoreData>(
  updater: (draft: ServerStoreData) => T
): { store: ServerStoreData; result: T } {
  const current = readServerStore();
  const cloned = structuredClone(current);
  const result = updater(cloned);
  if (!isDeepStrictEqual(cloned, current)) {
    writeServerStore(cloned);
  }
  return { store: cloned, result };
}
