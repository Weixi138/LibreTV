#!/usr/bin/env node
/**
 * verify-deliverable.mjs — 对 docs/sources 下的交付物做独立复核（不复用 harvest 的缓存）
 *
 * 校验三件事:
 *   1. 结构：JSON 能被 LibreTV 的订阅解析器接受（字段裁剪后 sources 数量、url 合法性、isAdult 透传）
 *   2. 存活：逐条重新请求 {api}?ac=list 与 ?ac=videolist&wd=庆余年
 *   3. 一致：JSON 与 default-sources.txt 的每条 url 都出现在复核通过集合里
 *
 * 用法: node docs/sources/tools/verify-deliverable.mjs [--date 2026-12-06] [--concurrency 6]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.join(HERE, '..');

const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const DATE = arg('date', new Date().toISOString().slice(0, 10));
const CONCURRENCY = Number(arg('concurrency', 6));
const TIMEOUT = 15000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const JSON_FILE = path.join(DOCS, `libretv-sources-${DATE}.json`);
const TXT_FILE = path.join(DOCS, 'default-sources.txt');

let fail = 0;
const line = (ok, msg) => {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
};

// ---------------- 1. 结构 ----------------
console.log('== 结构校验 ==');
const payload = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
line(Array.isArray(payload.sources) && payload.sources.length > 0, `sources 是非空数组 (n=${payload.sources?.length})`);

// 复刻 packages/shared/src/source-list.ts 的 normalizeUrl 规则
const normalizeUrl = (raw, trim) => {
  if (typeof raw !== 'string') return undefined;
  const t = raw.trim();
  if (!t || !/^https?:\/\//i.test(t)) return undefined;
  const w = t.replace(/[?#]+$/, '');
  try {
    new URL(w);
  } catch {
    return undefined;
  }
  return trim ? w.replace(/\/+$/, '') : w;
};

const parsed = [];
const seen = new Set();
for (const s of payload.sources) {
  const url = normalizeUrl(s.url, true);
  if (!url) {
    line(false, `url 非法: ${s.url}`);
    continue;
  }
  if (seen.has(url)) {
    line(false, `url 重复: ${url}`);
    continue;
  }
  seen.add(url);
  parsed.push({ name: (s.name || '').trim() || new URL(url).hostname, url, isAdult: s.isAdult === true });
}
line(parsed.length === payload.sources.length, `全部 ${payload.sources.length} 条 url 通过 normalizeUrl 且无重复`);
line(parsed.length <= 100, `未超过 MAX_VOD_SOURCES=100 (n=${parsed.length})`);

const adultCount = parsed.filter((s) => s.isAdult).length;
line(adultCount === 0, `交付物不含成人标记源 (n=${adultCount})`);

// default-sources.txt 必须是单行合法 JSON 数组
const txt = fs.readFileSync(TXT_FILE, 'utf8').trim();
line(!txt.includes('\n'), 'default-sources.txt 是单行');
let core = [];
try {
  core = JSON.parse(txt);
  line(Array.isArray(core) && core.length > 0, `default-sources.txt 解析为数组 (n=${core.length})`);
} catch {
  line(false, 'default-sources.txt 不是合法 JSON');
}
const coreUrls = core.map((c) => normalizeUrl(c.url, true)).filter(Boolean);
line(
  coreUrls.every((u) => seen.has(u)),
  'default-sources.txt 每条 url 都包含在完整清单中',
);
line(core.length <= 16, `DEFAULT_SOURCES 条目数适合塞进环境变量 (n=${core.length})`);
line(Buffer.byteLength(txt) < 4096, `default-sources.txt 字节数 ${Buffer.byteLength(txt)} < 4096`);

// 剔除名单硬校验：adult-dropped.json 里的每条 host 都不得出现在交付物中
const droppedFile = path.join(HERE, 'out', 'adult-dropped.json');
if (fs.existsSync(droppedFile)) {
  const dropped = JSON.parse(fs.readFileSync(droppedFile, 'utf8'));
  const deliveredHosts = new Set(parsed.map((s) => new URL(s.url).host));
  const leaked = dropped.filter((d) => deliveredHosts.has(d.host)).map((d) => `${d.name}(${d.host})`);
  line(leaked.length === 0, `剔除的成人源未回流交付物 (检查 ${dropped.length} 条, 泄漏 ${leaked.length}${leaked.length ? ': ' + leaked.join(', ') : ''})`);
}

// ---------------- 2. 存活复核 ----------------
console.log('\n== 存活复核（重新请求，不用缓存） ==');
const queue = [...parsed];
const results = [];
let done = 0;

async function probeOne(s) {
  const t0 = Date.now();
  const attempt = async (url) => {
    // 采集站线路抖动很常见（ECONNRESET / TLS 握手超时），单次失败不代表源已死。
    // 5 次退避重试的预算，仍失败才算真死。
    for (let i = 0; i < 5; i++) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { 'User-Agent': UA } });
        const text = await r.text();
        return { ok: true, json: JSON.parse(text.replace(/^\uFEFF/, '').trim()), tries: i + 1 };
      } catch (e) {
        if (i === 4) return { ok: false, err: `${e?.name}:${String(e?.cause?.code || e?.message || '').slice(0, 28)}` };
        await new Promise((res) => setTimeout(res, 600 * (i + 1)));
      }
    }
    return { ok: false, err: 'retry-exhausted' };
  };

  const a = await attempt(`${s.url}?ac=list`);
  if (!a.ok) return { ...s, alive: false, searchable: false, ms: Date.now() - t0, err: a.err };
  const j = a.json;
  const alive = j?.code === 1 || Array.isArray(j?.class);

  const b = await attempt(`${s.url}?ac=videolist&wd=${encodeURIComponent('庆余年')}`);
  if (!b.ok) return { ...s, alive, searchable: false, ms: Date.now() - t0, err: b.err };
  const j2 = b.json;
  const first = (j2?.list || [])[0] || {};
  const searchable = j2?.code === 1 && (j2?.list || []).length > 0 && /https?:\/\//.test(String(first.vod_play_url || ''));

  return {
    ...s,
    alive,
    searchable,
    ms: Date.now() - t0,
    total: Number(j?.total ?? 0),
    sample: String(first.vod_name || ''),
  };
}

async function worker() {
  while (queue.length) {
    const s = queue.shift();
    const r = await probeOne(s);
    results.push(r);
    done++;
    const tag = r.alive && r.searchable ? 'OK  ' : r.alive ? 'LIST' : 'DEAD';
    console.log(`[${String(done).padStart(2)}/${parsed.length}] ${tag} ${String(r.ms).padStart(5)}ms ${String(r.name).slice(0, 12).padEnd(12)} ${r.url}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

const good = results.filter((r) => r.alive && r.searchable);
line(good.length === parsed.length, `全部 ${parsed.length} 条同时通过存活 + 检索 (通过 ${good.length})`);

for (const r of results.filter((x) => !(x.alive && x.searchable))) {
  line(false, `未通过: ${r.name} ${r.url} alive=${r.alive} searchable=${r.searchable} err=${r.err || ''}`);
}

// 核心源必须全部可用
for (const u of coreUrls) {
  const r = results.find((x) => x.url === u);
  line(!!r && r.alive && r.searchable, `DEFAULT_SOURCES 可用: ${r?.name || u}`);
}

// ---------------- 3. 汇总 ----------------
console.log('\n== 汇总 ==');
const avg = Math.round(good.reduce((s, r) => s + r.ms, 0) / (good.length || 1));
console.log(`复核 ${parsed.length} 条，通过 ${good.length}，平均往返 ${avg}ms，最慢 ${Math.max(...good.map((r) => r.ms))}ms`);
fs.writeFileSync(
  path.join(HERE, 'out', 'verify-result.json'),
  JSON.stringify({ date: DATE, checkedAt: new Date().toISOString(), avg, results }, null, 2),
);

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
