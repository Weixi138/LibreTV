import { AsyncLocalStorage } from 'node:async_hooks';
import type { LookupAddress } from 'node:dns';
import { lookup as callbackLookup } from 'node:dns';
import dns from 'node:dns/promises';
import { Agent, buildConnector, fetch as undiciFetch, ProxyAgent } from 'undici';
import type { Dispatcher } from 'undici';

/** 去掉 URL.hostname 对 IPv6 附加的方括号（"[::1]" → "::1"） */
function stripBrackets(host: string): string {
  return host.trim().replace(/^\[+|\]+$/g, '');
}

/**
 * IPv4-mapped / IPv4-compatible IPv6 还原为点分十进制，命中不到时返回 null。
 * "::ffff:192.168.1.100" 与 "::ffff:c0a8:164" 都会归一化成 "192.168.1.100"，
 * 否则这类地址会绕过下面的私网规则被当成公网放行。
 */
function toIPv4(ip: string): string | null {
  const v = ip.replace(/^0:0:0:0:0:/i, '::'); // 全写形式
  const dotted = /^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (dotted) return dotted[1];
  const hex = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(v);
  if (!hex) return null;
  const n = (((parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16)) >>> 0);
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/** 判断 IP 是否为私有/回环/链路本地/保留地址（SSRF 防护） */
export function isPrivateIP(ip: string): boolean {
  let v = stripBrackets(ip.trim());
  v = toIPv4(v) ?? v;
  if (/^(127\.|0\.0\.0\.0$|::1$|::$|fe80:|fc|fd)/i.test(v)) return true;
  if (v.startsWith('10.')) return true;
  if (v.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(v)) return true;
  if (v.startsWith('169.254.')) return true; // 链路本地（含云元数据 169.254.169.254）
  if (v.startsWith('100.64.')) return true; // CGNAT
  if (v.startsWith('192.0.0.')) return true; // 协议分配块
  return false;
}

const BLOCKED_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);

/**
 * DNS 结果短 TTL 缓存：高频热点域名（豆瓣、采集站）每次请求都解析一次 DNS 既慢又容易被上游
 * 限速。60 秒 TTL + 1000 条上限，既压低解析开销，又把 DNS Rebinding 的可行窗口限制在 TTL 内；
 * 命中缓存后依然会重新执行私网 IP 判定，缓存只省解析、不放宽校验。
 *
 * 应用层预检（dns/promises）与连接层（callback dns.lookup）是两道独立防线，
 * 缓存按 resolver 分域，互不交叉污染：连接层用宽松口径（allowPrivate）解析出的私网结果
 * 不会反过来改写应用层预检的判断（反之亦然）。
 */
const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX_ENTRIES = 1000;

interface DnsCacheEntry {
  addresses: LookupAddress[];
  expiresAt: number;
}

const dnsCache = new Map<string, DnsCacheEntry>();

/** 清空 DNS 缓存（单测隔离用；正常运行时条目到期自动失效） */
export function clearDnsCache(): void {
  dnsCache.clear();
}

function readDnsCache(scope: 'precheck' | 'connect', hostname: string): LookupAddress[] | undefined {
  const key = `${scope}:${hostname.toLowerCase()}`;
  const entry = dnsCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    dnsCache.delete(key);
    return undefined;
  }
  return entry.addresses;
}

function writeDnsCache(scope: 'precheck' | 'connect', hostname: string, addresses: LookupAddress[]): void {
  if (addresses.length === 0) return;
  const key = `${scope}:${hostname.toLowerCase()}`;
  if (!dnsCache.has(key) && dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
    // 先回收已过期条目；仍超限再逐出最早写入的一条
    const now = Date.now();
    for (const [k, v] of dnsCache) {
      if (now > v.expiresAt) dnsCache.delete(k);
    }
    if (dnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
      const oldest = dnsCache.keys().next().value;
      if (oldest !== undefined) dnsCache.delete(oldest);
    }
  }
  dnsCache.set(key, { addresses, expiresAt: Date.now() + DNS_CACHE_TTL_MS });
}

/** URL 字面量校验：协议白名单 + 主机名/字面量 IP 黑名单 */
export function isValidProxyUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = stripBrackets(parsed.hostname); // "[::1]" 也要能被黑名单命中
    if (BLOCKED_HOSTNAMES.has(host)) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
      if (isPrivateIP(host)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** DNS 解析后校验目标主机名是否解析到内网/保留地址 */
export async function isBlockedByDNS(urlString: string): Promise<boolean> {
  try {
    const hostname = stripBrackets(new URL(urlString).hostname);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
      return isPrivateIP(hostname);
    }
    let result = readDnsCache('precheck', hostname);
    if (!result) {
      result = await dns.lookup(hostname, { all: true });
      writeDnsCache('precheck', hostname, result);
    }
    return result.some((r) => isPrivateIP(r.address));
  } catch {
    return false; // 解析失败不阻断，交给后续请求处理
  }
}

export type UpstreamVerdict = { ok: true } | { ok: false; reason: string };

/**
 * 出网请求的统一校验入口：字面量校验 + DNS 解析校验。
 *
 * 任何由用户输入驱动的服务端请求（采集站搜索/详情、代理转发）都必须先过这一关，
 * 否则服务器会变成内网探测跳板（/api/search 曾直接用用户传的 source.url 发请求）。
 */
export async function checkUpstreamAllowed(urlString: string): Promise<UpstreamVerdict> {
  if (!isValidProxyUrl(urlString)) {
    return { ok: false, reason: '目标地址不在允许范围内（仅支持公网 http/https）' };
  }
  if (await isBlockedByDNS(urlString)) {
    return { ok: false, reason: '目标地址解析到私有/保留网络' };
  }
  return { ok: true };
}

/**
 * 内部弹幕聚合侧车（danmu_api）的受控白名单校验。
 *
 * Docker 编排里 danmu_api 以 `danmu-api:9321` 这种内网名字存在，天然会被
 * checkUpstreamAllowed 判为「解析到私有网络」而拒绝。这里开的是**唯一一扇**
 * 钉死 origin 的小门，规则刻意做得比服务发现更严格：
 *
 * 1. 必须由部署者显式配置 `DANMAKU_INTERNAL_URL`，未配置一律拒绝（缺省不放行任何内网）；
 * 2. 目标 URL 的 origin（protocol + hostname + port）必须与配置值**完全一致**；
 * 3. 比较走 `URL.origin`，由 WHATWG 解析器完成小写化与默认端口归一化，
 *    因此 `http://danmu-api:9321.evil.com`、`http://danmu-api.evil.com:9321`、
 *    `http://user:pw@evil.com/#danmu-api:9321`、`http://danmu-api:9322` 这类
 *    拼装伪造都无法命中；非法端口/非法协议直接判 false；
 * 4. 本函数**不参与** checkUpstreamAllowed 的判定——全局 SSRF 口径保持原样，
 *    只有确实要访问这个精确 origin 的调用方才单独传 allowPrivate。
 */
export function isAllowedInternalDanmakuUrl(urlString: string): boolean {
  const configured = (process.env.DANMAKU_INTERNAL_URL || '').trim();
  if (!configured) return false;

  let allowed: URL;
  try {
    allowed = new URL(configured);
  } catch {
    return false;
  }
  if (allowed.protocol !== 'http:' && allowed.protocol !== 'https:') return false;
  if (!allowed.hostname) return false;

  let target: URL;
  try {
    target = new URL(String(urlString || '').trim());
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;

  return target.origin === allowed.origin;
}

/** 直播场景是否放行内网地址（自建 IPTV）；由部署者显式开启 */
export function allowLivePrivate(): boolean {
  return process.env.LIVE_ALLOW_PRIVATE === '1';
}

/**
 * 直播地址专用校验：协议必须 http(s)，默认仍拒绝内网，但部署者可用
 * LIVE_ALLOW_PRIVATE=1 显式放行（自建 IPTV 常位于内网）。
 *
 * 与点播侧 checkUpstreamAllowed 的区别只在这一处开关：
 * 订阅/播放列表若沿用点播那把尺子，会静默过滤掉内网自建源。
 */
export async function checkLiveUrlAllowed(urlString: string): Promise<UpstreamVerdict> {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: '直播地址仅支持 http/https 协议' };
    }
  } catch {
    return { ok: false, reason: '无效的直播地址' };
  }
  if (allowLivePrivate()) return { ok: true };
  return checkUpstreamAllowed(urlString);
}


export interface SSRFProtectionContext {
  active: boolean;
  allowPrivate?: boolean;
}

const ssrfStorage = new AsyncLocalStorage<SSRFProtectionContext>();

/**
 * 创建受连接级 SSRF / DNS Rebinding 防护的专用 undici Agent（每次调用返回新实例，
 * 生产路径请使用下方的 getSSRFAgent 复用连接池）。
 *
 * 核心机制（解决 #941）：
 * 1. 独立 Dispatcher：避免复用全局或其他作用域的连接池，杜绝通过已有的 keep-alive socket 绕过连接层校验；
 * 2. 连接前检查：拦截目标为字面量私网 IP 及黑名单主机名（如 127.0.0.1、localhost）；
 * 3. 连接时 DNS 校验：通过 safeLookup（使用标准 callback 签名的 node:dns 接口）解析域名，
 *    只要解析结果包含任何私网/保留 IP，立即抛出 ERR_SSRF_BLOCKED 中断连接，杜绝 DNS Rebinding TOCTOU 绕过；
 * 4. 连接保活：keep-alive 复用仅限同一 Agent 内（即同一 allowPrivate 分桶），
 *    不跨安全作用域共享 socket；每次建连（含复用前的重连）仍重新执行私网判定。
 */
export function createSSRFAgent(options: { allowPrivate?: boolean } = {}): Agent {
  const { allowPrivate = false } = options;

  function safeLookup(
    hostname: string,
    opts: unknown,
    cb: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void
  ): void {
    const cleanHost = stripBrackets(hostname);
    if (!allowPrivate && BLOCKED_HOSTNAMES.has(cleanHost.toLowerCase())) {
      const blockErr = Object.assign(new Error(`目标主机名在黑名单中 (${hostname})`), {
        code: 'ERR_SSRF_BLOCKED',
      });
      return cb(blockErr, '');
    }

    const cached = readDnsCache('connect', cleanHost);
    if (cached) {
      const blocked = !allowPrivate && cached.some((item) => isPrivateIP(item.address));
      if (blocked) {
        const blockErr = Object.assign(new Error(`目标地址解析到私有/保留网络 (${cached[0].address})`), {
          code: 'ERR_SSRF_BLOCKED',
        });
        return cb(blockErr, '');
      }
      const wantAll = opts && typeof opts === 'object' && (opts as { all?: boolean }).all;
      if (wantAll) return cb(null, cached);
      return cb(null, cached[0].address, cached[0].family);
    }

    callbackLookup(cleanHost, { all: true }, (err, addresses) => {
      if (err) return cb(err, '');
      const list = Array.isArray(addresses) ? addresses : [];
      if (list.length === 0) {
        return cb(new Error(`未找到主机地址: ${hostname}`), '');
      }
      writeDnsCache('connect', cleanHost, list);
      if (!allowPrivate) {
        for (const item of list) {
          if (isPrivateIP(item.address)) {
            const blockErr = Object.assign(new Error(`目标地址解析到私有/保留网络 (${item.address})`), {
              code: 'ERR_SSRF_BLOCKED',
            });
            return cb(blockErr, '');
          }
        }
      }

      const wantAll = opts && typeof opts === 'object' && (opts as { all?: boolean }).all;
      if (wantAll) {
        cb(null, list);
      } else {
        cb(null, list[0].address, list[0].family);
      }
    });
  }

  const baseConnector = buildConnector({
    lookup: safeLookup as unknown as (hostname: string, options: import('node:dns').LookupOptions, callback: (err: NodeJS.ErrnoException | null, address: string | import('node:dns').LookupAddress[], family?: number) => void) => void,
  });

  function ssrfConnect(opts: buildConnector.Options, cb: buildConnector.Callback) {
    const cleanHost = stripBrackets(opts.hostname || '');
    if (!allowPrivate) {
      if (BLOCKED_HOSTNAMES.has(cleanHost.toLowerCase())) {
        const blockErr = Object.assign(new Error(`目标主机名在黑名单中 (${cleanHost})`), {
          code: 'ERR_SSRF_BLOCKED',
        });
        return cb(blockErr, null);
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleanHost) || cleanHost.includes(':')) {
        if (isPrivateIP(cleanHost)) {
          const blockErr = Object.assign(new Error(`目标地址属于私有/保留网络 (${cleanHost})`), {
            code: 'ERR_SSRF_BLOCKED',
          });
          return cb(blockErr, null);
        }
      }
    }
    return baseConnector(opts, cb);
  }

  return new Agent({
    connect: ssrfConnect,
    pipelining: 0,
    keepAliveTimeout: 15_000,
    keepAliveMaxTimeout: 60_000,
    connections: 32,
  });
}

/**
 * 模块级安全 Agent 池：按 allowPrivate 分桶复用连接。
 * 不同安全作用域绝不共用一个 Agent，因此不会出现「宽松作用域建立的 keep-alive 连接
 * 被严格作用域复用」的绕过（对应 ssrf.test 的同域名复用用例）。
 */
const ssrfAgentPool = new Map<boolean, Agent>();

export function getSSRFAgent(options: { allowPrivate?: boolean } = {}): Agent {
  const allowPrivate = options.allowPrivate === true;
  let agent = ssrfAgentPool.get(allowPrivate);
  if (!agent) {
    agent = createSSRFAgent({ allowPrivate });
    ssrfAgentPool.set(allowPrivate, agent);
  }
  return agent;
}

/** 销毁并清空安全 Agent 池（单测隔离用） */
export function resetSSRFAgentPool(): void {
  for (const agent of ssrfAgentPool.values()) agent.destroy().catch(() => {});
  ssrfAgentPool.clear();
  for (const agent of proxyAgentPool.values()) agent.destroy().catch(() => {});
  proxyAgentPool.clear();
}

/**
 * 读取部署者显式配置的出网代理地址；未配置返回 null。
 *
 * 只认 HTTPS_PROXY / https_proxy / HTTP_PROXY / http_proxy。macOS 的系统代理
 * 设置（networksetup）不会被 Node/undici 继承，必须通过环境变量显式告知应用，
 * 否则应用仍然直连，表现为「curl 走代理能通、应用里 403/超时」。
 */
export function getUpstreamProxyUrl(): string | null {
  const raw =
    process.env.HTTPS_PROXY ??
    process.env.https_proxy ??
    process.env.HTTP_PROXY ??
    process.env.http_proxy;
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.href;
}

/** 目标主机是否命中 NO_PROXY / no_proxy（命中则直连，不走代理） */
export function isNoProxyHost(hostname: string): boolean {
  const raw = process.env.NO_PROXY ?? process.env.no_proxy;
  if (!raw) return false;
  const host = stripBrackets(hostname).toLowerCase();
  for (const entry of raw.split(/[,\s]+/)) {
    const item = entry.trim().toLowerCase();
    if (!item) continue;
    if (item === '*') return true;
    const bare = item.startsWith('.') ? item.slice(1) : item;
    if (host === bare || host.endsWith(`.${bare}`)) return true;
  }
  return false;
}

/** 从 fetch 入参里取出目标 URL（string / URL / Request 三种形态） */
function requestTargetUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url ?? '';
}

/**
 * 创建出网 dispatcher：配置了代理且目标未命中 NO_PROXY 时走 ProxyAgent，
 * 否则走连接级 SSRF Agent。
 *
 * 走代理时连接层 SSRF 校验（safeLookup / ssrfConnect）不再生效——TCP 连接由
 * 代理建立、目标域名也由代理解析。应用层校验（isValidProxyUrl + isBlockedByDNS）
 * 在每次请求前仍然执行，内网/保留地址目标依旧会被拦下。
 *
 * 直连与代理两种 dispatcher 都按配置分桶复用连接池，避免每次出站重建 TCP。
 */
export function createUpstreamDispatcher(
  options: { allowPrivate?: boolean; url?: string } = {}
): Dispatcher {
  const proxyUrl = getUpstreamProxyUrl();
  if (proxyUrl) {
    let targetHost = '';
    try {
      targetHost = new URL(options.url ?? '').hostname;
    } catch {
      targetHost = '';
    }
    if (!targetHost || !isNoProxyHost(targetHost)) {
      let agent = proxyAgentPool.get(proxyUrl);
      if (!agent) {
        agent = new ProxyAgent({ uri: proxyUrl });
        proxyAgentPool.set(proxyUrl, agent);
      }
      return agent;
    }
  }
  return getSSRFAgent({ allowPrivate: options.allowPrivate });
}

const proxyAgentPool = new Map<string, ProxyAgent>();

const GLOBAL_FETCH_WRAPPED = Symbol.for('libretv.ssrf.fetch.wrapped');

/**
 * 安装安全的 fetch SSRF 防护包装器。
 * 仅在 runWithSSRFProtection 激活的作用域内生效，自动注入安全专用的 Agent，
 * 不影响外部全局网络通信，杜绝 monkey-patch net.Socket.prototype 造成的全局副作用。
 *
 * 受保护的那一路必须用**依赖自带的 undici 的 fetch** 发请求，不能把我们的 Agent
 * 当 dispatcher 交给运行时内置 fetch：dispatcher 与 fetch 分属两个 undici 副本时，
 * 接口并不保证兼容。实测（issue #984）：
 * - Node 22 / 24：内置 undici 与 undici@6 同代，能接受，请求正常出网；
 * - Node 26：内置 undici 已换到 7.x，对 6.x dispatcher 递进来的 handler 校验
 *   `onError` 不通过，在建立连接之前就同步抛 `TypeError: fetch failed`
 *   （cause: `InvalidArgumentError: invalid onError method`，耗时 11ms、请求根本没出网），
 *   表现得像「网络挂了」。连不带自定义 connector 的裸 `new Agent()` 也一样失败，
 *   说明与我们的 safeLookup 无关，纯粹是跨副本不兼容。
 * 用同一份 undici 的 fetch 之后，运行时内置 undici 怎么换代都影响不到这里。
 */
export function installFetchSSRFProtection(): void {
  const g = globalThis as unknown as Record<symbol, boolean>;
  if (g[GLOBAL_FETCH_WRAPPED]) return;
  g[GLOBAL_FETCH_WRAPPED] = true;

  const originalFetch = globalThis.fetch;

  globalThis.fetch = async function ssrfProtectedFetch(
    input: RequestInfo | URL,
    init?: RequestInit & { dispatcher?: unknown }
  ): Promise<Response> {
    const ctx = ssrfStorage.getStore();
    if (!ctx || !ctx.active) {
      return originalFetch(input, init);
    }

    // 在受保护作用域内，如果未提供专属 dispatcher，自动注入安全专用的 Agent（池化复用）
    const agent = createUpstreamDispatcher({
      allowPrivate: ctx.allowPrivate,
      url: requestTargetUrl(input),
    });
    // input/init 走 undici 自己的重载签名：DOM 的 Request 类型与 undici 的
    // Request 类型在 duplex 上要求不同，直接传会报类型不兼容，这里只是同族对象互转
    // 注意：agent 是模块级池化实例，绝不能在这里 close/destroy，
    // 否则后续同类请求会在已关闭的池上失败。
    return await undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...(init as object),
      dispatcher: agent,
    }) as unknown as Response;
  };
}

// 兼容别名
export const installConnectionSSRFProtection = installFetchSSRFProtection;

// 模块加载时自动安装防护
installFetchSSRFProtection();

/**
 * 在受连接级 SSRF / DNS Rebinding 防护的作用域中执行异步请求
 */
export function runWithSSRFProtection<T>(
  options: { allowPrivate?: boolean } = {},
  fn: () => Promise<T>
): Promise<T> {
  return ssrfStorage.run({ active: true, allowPrivate: options.allowPrivate }, fn);
}
