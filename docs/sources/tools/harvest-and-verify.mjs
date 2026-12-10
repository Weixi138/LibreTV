#!/usr/bin/env node
/**
 * harvest-and-verify.mjs — LibreTV 采集源「收割 + 实测 + 结构化度量」一体化流水线
 *
 * 用法:
 *   node docs/sources/tools/harvest-and-verify.mjs                    # 用同目录 pool.json
 *   node docs/sources/tools/harvest-and-verify.mjs --pool X.json      # 指定候选池
 *   node docs/sources/tools/harvest-and-verify.mjs --concurrency 6 --timeout 15000 --attempts 2
 *   node docs/sources/tools/harvest-and-verify.mjs --write            # 覆写 docs/sources 下交付物
 *   node docs/sources/tools/harvest-and-verify.mjs --no-cache         # 忽略 out/cache 重抓
 *   node docs/sources/tools/harvest-and-verify.mjs --keep-adult       # 保留成人源（默认剔除）
 *
 * 产出:
 *   tools/out/final-sources.json   全量实测结果（含每源分类桶、海外总量、耗时、品牌归并信息）
 *   tools/out/report.md            人读报告
 *
 * 成人源策略（默认）:
 *   成人标记源不进交付物，也不进 final-sources.json 的定稿段；它们单独落在
 *   tools/out/adult-dropped.json 供审计。交付物里 isAdult 字段恒为缺失，
 *   下游 LibreTV 的「成人内容过滤」开关仍然对「正常站里的伦理片分类」生效。
 *   加 --write 时: ../libretv-sources-<date>.json  ../default-sources.txt
 *
 * 判定标准（苹果 CMS V10 / MacCMS10 通用）:
 *   存活   GET {api}?ac=list                     -> code===1 或 class 数组非空
 *   可搜   GET {api}?ac=videolist&wd=<kw>        -> code===1 && list.length>0 && 首条 vod_play_url 含 http
 *   片库   GET {api}?ac=videolist&t=<type_id>&pg=1 -> total 字段
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'out');
const CACHE_DIR = path.join(OUT_DIR, 'cache');

// ---------------------------------------------------------------- CLI
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const flag = (k) => argv.includes(`--${k}`);

const POOL_FILE = path.resolve(arg('pool', path.join(HERE, 'pool.json')));
const CONCURRENCY = Number(arg('concurrency', 6));
const TIMEOUT = Number(arg('timeout', 15000));
const ATTEMPTS = Number(arg('attempts', 2));
const USE_CACHE = !flag('no-cache');
const WRITE = flag('write');
// 默认剔除成人标记源；--keep-adult 仅用于审计对照，不写进交付物。
const KEEP_ADULT = flag('keep-adult');
const DATE = new Date().toISOString().slice(0, 10);

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 采集站证书过期/自签常见，探测期放宽；写进 LibreTV 后由服务端 undici 处理
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ---------------------------------------------------------------- 分类桶
// 只做「分类名 -> 桶」的显式映射，不做模糊猜测。
// 注意 MacCMS 的「电影」通常按类型切（动作片/喜剧片…），地区只在剧集/动漫/综艺上体现，
// 所以「欧美电影」「日韩电影」两个桶在多数站天然为 0，这是数据事实而非缺陷。
const BUCKETS = {
  欧美剧: [/^欧美剧$/, /^美剧$/, /^美国剧$/, /^欧美连续剧$/],
  日韩剧: [/^韩剧$/, /^韩国剧$/, /^日剧$/, /^日本剧$/, /^日韩剧$/, /^马泰剧$/, /^泰剧$/, /^泰国剧$/, /^东南亚剧$/],
  港台剧: [/^香港剧$/, /^台湾剧$/, /^港台剧$/, /^港澳剧$/],
  欧美电影: [/^欧美片$/, /^欧美电影$/],
  日韩电影: [/^日韩片$/, /^日韩电影$/],
  海外综艺: [/^欧美综艺$/, /^日韩综艺$/, /^港台综艺$/, /^香港综艺$/, /^台湾综艺$/, /^韩国综艺$/, /^日本综艺$/],
  海外动漫: [/^海外动漫$/, /^欧美动漫$/, /^日本动漫$/, /^日韩动漫$/, /^韩国动漫$/, /^港台动漫$/, /^香港动漫$/],
  动漫: [/^(动漫|动画片|动画|动漫片)$/, /^中国动漫$/, /^国产动漫$/, /^动画电影$/],
  短剧: [/^短剧/, /^AI漫剧$/, /^漫剧$/, /^AI短剧$/],
  综艺: [/^综艺$/, /^综艺片$/, /^大陆综艺$/],
  体育: [/^体育/, /^足球$/, /^篮球$/, /^网球$/, /^台球$/, /^斯诺克$/, /^其他赛事$/],
  纪录: [/^纪录/, /^记录片$/],
};
const OVERSEAS = ['欧美剧', '日韩剧', '港台剧', '欧美电影', '日韩电影', '海外综艺', '海外动漫'];

// 成人分类判定：两把尺子同时看，避免「正常站带一个伦理片分类」被误杀。
const ADULT_TERM =
  /(无码|有码|偷拍|自拍|嫖妓|学生妹|黑料|监控|网红|破处|人兽|口交|母狗|媚黑|重口|探花|约炮|绿帽|东京热|一本道|FC2|素人|会所|技师|流出|三级|伦理|情色|麻豆|人妻|萝莉|群交|巨乳|乱伦|女优|调教|成人|AV|换脸)/i;
// 正常影视分类信号：出现任一即说明这是综合影视站
const NORMAL_CLASS =
  /^(电影|电视剧|连续剧|动漫|动画片|综艺|短剧|纪录片|动作片|喜剧片|爱情片|科幻片|恐怖片|剧情片|战争片|国产剧|内地剧|欧美剧|香港剧|台湾剧|韩剧|韩国剧|日剧|日本剧|美剧|美国剧|大陆综艺|体育)/;

const isAdultClasses = (names) => {
  const total = names.length || 1;
  const adultHits = names.filter((n) => ADULT_TERM.test(n)).length;
  const normalHits = names.filter((n) => NORMAL_CLASS.test(n)).length;
  // 强信号：成人词命中 >= 3，且（占比 >= 25% 或 正常分类信号 <= 2）
  if (adultHits >= 3 && (adultHits / total >= 0.25 || normalHits <= 2)) return true;
  // 强信号：成人词占比过半
  if (adultHits / total >= 0.5) return true;
  return false;
};

// ---------------------------------------------------------------- 名称规范化
// 上游池里的名字混着 emoji、分隔符、繁体、格式后缀、拼音域名，统一洗成展示名。
const TRAD = { 風: '风', 視: '视', 資: '资', 源: '源', 劇: '剧', 動: '动', 綜: '综', 藝: '艺', 樂: '乐', 網: '网', 線: '线', 龍: '龙', 雲: '云', 極: '极' };
function normalizeName(name, api) {
  let s = String(name || '');
  // 去 emoji / 变体选择符 / 杂符号
  s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{2700}-\u{27BF}]/gu, '');
  // 去采集器前缀与格式后缀
  s = s.replace(/^csp_(xml|json)_/i, '').replace(/\[(直连|备用|镜像|切)\]|\((切|直连|备用|镜像)\)/g, '');
  // 去分隔符与多余空格
  s = s.replace(/[|｜•·┃│]/g, ' ').replace(/\s+/g, ' ').trim();
  // 去残留的「影视」泛前缀
  s = s.replace(/^影视\s+/, '');
  // 繁体转简体（仅常见字，避免引入完整转换表）
  s = s.replace(/[風視資劇動綜藝樂網線龍雲極]/g, (c) => TRAD[c] || c);
  // 中文之间残留的空格去掉（"暴风 资源" -> "暴风资源"）
  s = s.replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1');
  // 短品牌名补全后缀（"量子" -> "量子资源"），纯英文/含数字的不动
  if (!/[A-Za-z]/.test(s) && s.length <= 4 && !/(资源|影视|影音|采集|动漫|影院|剧场)$/.test(s)) {
    s = `${s}资源`;
  }
  if (!s) {
    try {
      s = new URL(api).host.replace(/^www\./, '').split('.')[0];
    } catch {
      s = api;
    }
  }
  return s;
}

// ---------------------------------------------------------------- 池
const pool = new Map();
function push(name, api, from) {
  if (!api) return;
  let clean;
  try {
    const u = new URL(String(api).trim());
    clean = `${u.origin}${u.pathname.replace(/\/{2,}/g, '/')}`.replace(/\/+$/, '');
  } catch {
    return;
  }
  // 排除非标准通道：/at/xml、/at/m3u8、/at/json 是「指定输出格式」的旁路，
  // spider jar、python 源不是 MacCMS 接口
  if (/\/at\/(xml|m3u8|json)|\.jar$|\.py$/i.test(clean)) return;
  const key = clean.toLowerCase();
  if (!pool.has(key)) {
    pool.set(key, { name: normalizeName(name, clean), api: clean, from: from || 'unknown' });
  }
}

if (!fs.existsSync(POOL_FILE)) {
  console.error(`候选池不存在: ${POOL_FILE}`);
  process.exit(1);
}
{
  const raw = JSON.parse(fs.readFileSync(POOL_FILE, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.sources || raw.apis || raw.list || [];
  for (const c of list) push(c.name, c.api || c.url, c.from || c.upstream);
}
console.log(`候选池 ${POOL_FILE}\n候选数 ${pool.size} (去重后)  缓存 ${USE_CACHE ? '开' : '关'}\n`);

// ---------------------------------------------------------------- 抓取（带重试 + 磁盘缓存）
fs.mkdirSync(CACHE_DIR, { recursive: true });
const cacheKey = (u) => crypto.createHash('sha1').update(u).digest('hex').slice(0, 20);

async function getJson(url) {
  const ck = path.join(CACHE_DIR, `${cacheKey(url)}.json`);
  if (USE_CACHE && fs.existsSync(ck)) {
    try {
      return JSON.parse(fs.readFileSync(ck, 'utf8'));
    } catch {
      /* 缓存损坏则重抓 */
    }
  }

  let last = { ok: false, ms: 0 };
  for (let i = 0; i < ATTEMPTS; i++) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT),
        headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
        redirect: 'follow',
      });
      const text = await res.text();
      const ms = Date.now() - t0;
      if (!res.ok) {
        last = { ok: false, ms, status: res.status };
        continue;
      }
      const clean = text.replace(/^\uFEFF/, '').trim();
      let json;
      try {
        json = JSON.parse(clean);
      } catch {
        last = { ok: false, ms, status: res.status, err: `非JSON:${clean.slice(0, 24)}` };
        continue;
      }
      const out = { ok: true, ms, json };
      fs.writeFileSync(ck, JSON.stringify(out));
      return out;
    } catch (e) {
      last = {
        ok: false,
        ms: Date.now() - t0,
        err: e?.name === 'TimeoutError' ? '超时' : String(e?.message || e).slice(0, 40),
      };
    }
  }
  return last;
}

function judgePlay(json) {
  const list = Array.isArray(json?.list) ? json.list : [];
  if (json?.code !== 1 || !list.length) return { ok: false, n: list.length };
  const f = list[0] || {};
  return {
    ok: /https?:\/\//.test(String(f.vod_play_url || '')),
    n: list.length,
    sample: String(f.vod_name || '').slice(0, 40),
    playFrom: String(f.vod_play_from || ''),
  };
}

const KEYWORDS = [
  ['cn', '庆余年'],
  ['en', '权力的游戏'],
  ['jp', '请回答1988'],
];

async function probe(entry) {
  const r = { name: entry.name, api: entry.api, from: entry.from, host: '', checkedAt: DATE };
  try {
    r.host = new URL(entry.api).host;
  } catch {
    r.host = entry.api;
  }

  const list = await getJson(`${entry.api}?ac=list`);
  r.alive = !!(list.json && (list.json.code === 1 || Array.isArray(list.json.class)));
  r.listMs = list.ms;
  if (!r.alive) {
    r.ok = false;
    r.err = list.err || (list.status ? `HTTP ${list.status}` : 'no-json');
    return r;
  }

  const classes = (list.json.class || [])
    .map((c) => ({ id: c.type_id, name: String(c.type_name || '').trim() }))
    .filter((c) => c.name);
  r.classCount = classes.length;
  r.classNames = classes.map((c) => c.name);
  r.isAdult = isAdultClasses(r.classNames);

  // 内容指纹（用于识别「同片库不同域名」的镜像站）
  // 1) vod_id 空间：镜像站共用一个数据库，同一分页返回的 id 高度重合；不同品牌 id 完全不重叠。
  // 2) 封面 CDN 主机：每个品牌有固定图床域名，镜像站共用。
  // 片名不可用作指纹——同类采集站首页片名 Jaccard 常达 0.90+。
  // 单页 20 条噪声太大（同库镜像实测 0.67~0.875），采两页 40 条。
  const ids = [];
  const names = [];
  let picHost = '';
  for (const pg of [1, 2]) {
    const d = await getJson(`${entry.api}?ac=detail&pg=${pg}`);
    const l = Array.isArray(d.json?.list) ? d.json.list : [];
    for (const v of l) {
      if (v?.vod_id != null) ids.push(String(v.vod_id));
      const n = String(v?.vod_name || '').trim().toLowerCase().replace(/[\s\-_:：·.,，、()（）\[\]【】]/g, '');
      if (n.length >= 2) names.push(n);
    }
    if (!picHost) picHost = String(l[0]?.vod_pic || '').split('/')[2] || '';
  }
  r.fpIds = [...new Set(ids)];
  r.fpNames = [...new Set(names)];
  r.fpPicHost = picHost;

  for (const [k, wd] of KEYWORDS) {
    const g = await getJson(`${entry.api}?ac=videolist&wd=${encodeURIComponent(wd)}`);
    const h = g.json ? judgePlay(g.json) : { ok: false, n: 0 };
    r[k] = { ok: h.ok, count: h.n, ms: g.ms, sample: h.sample || '' };
  }
  r.ok = r.cn.ok || r.en.ok || r.jp.ok;
  if (!r.ok) return r;

  r.buckets = {};
  for (const [label, rules] of Object.entries(BUCKETS)) {
    const hits = classes.filter((c) => rules.some((re) => re.test(c.name)));
    let sum = 0;
    for (const h of hits.slice(0, 3)) {
      const p = await getJson(`${entry.api}?ac=videolist&t=${h.id}&pg=1`);
      const t = Number(p.json?.total ?? 0);
      if (Number.isFinite(t) && t > 0) sum += t;
    }
    r.buckets[label] = sum;
  }
  r.overseasTotal = OVERSEAS.reduce((s, k) => s + (r.buckets[k] || 0), 0);
  r.libraryTotal = Object.values(r.buckets).reduce((s, v) => s + v, 0);
  return r;
}

// ---------------------------------------------------------------- 并发跑
const queue = [...pool.values()];
const results = [];
let done = 0;

async function worker() {
  while (queue.length) {
    const e = queue.shift();
    let r;
    try {
      r = await probe(e);
    } catch (err) {
      r = { name: e.name, api: e.api, host: '', ok: false, alive: false, err: String(err).slice(0, 40) };
    }
    results.push(r);
    done++;
    const tag = r.ok ? (r.isAdult ? 'ADULT' : ' OK  ') : ' DEAD ';
    const cn = r.cn ? (r.cn.ok ? 'Y' : '.') : '-';
    const en = r.en ? (r.en.ok ? 'Y' : '.') : '-';
    const jp = r.jp ? (r.jp.ok ? 'Y' : '.') : '-';
    console.log(
      `[${String(done).padStart(2)}/${pool.size}] ${tag} cn/en/jp=${cn}${en}${jp} ` +
        `海外=${String(r.overseasTotal || 0).padStart(6)} ${String(r.name).slice(0, 16).padEnd(16)} ${r.api}`,
    );
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// ---------------------------------------------------------------- 去重定稿（两级）
// 第一级：同域名多路径只留一条。选择必须**确定性**——不能按延迟挑，否则每次重跑
// 都会换一个镜像域名，清单在 diff 里看起来天天变。规则按优先级：
//   https > 标准路径 > 路径最短 > 字母序
const STD_PATH = /provide\/vod$|api_mac10\.php$|apijson\.php$|api\/provide\/vod$|inc\/api/i;
function domainScore(r) {
  return (
    (r.api.startsWith('https') ? 4 : 0) +
    (STD_PATH.test(r.api) ? 2 : 0) +
    (r.api.includes('//www.') ? 1 : 0)
  );
}
const byHost = new Map();
for (const r of results.filter((x) => x.ok)) {
  const prev = byHost.get(r.host);
  if (!prev) {
    byHost.set(r.host, r);
    continue;
  }
  const d = domainScore(r) - domainScore(prev);
  if (d > 0 || (d === 0 && r.api.length < prev.api.length) || (d === 0 && r.api.length === prev.api.length && r.api < prev.api)) {
    byHost.set(r.host, r);
  }
}

// 第二级：品牌归并（镜像站 = 同一片库换域名）。
//
// 实测标定（2026-12-06，78 个候选全量采样）：
//   图床域名是最强品牌信号：红牛 hongniuzyimage / 魔都 www.mdzypic / 最大 ok.zuidapic /
//   非凡 pic.feifeixiang / 暴风 p.bfp261112 / 量子 p.lzp261118 / 素博-速播-新浪 xl.xltupian …
//   同品牌不同端点 id 可能完全不同（优质 3 个端点 idJac=0 但片名 100% 一致），
//   同图床也可能是不同分片（优质 api.1080zyku 与 api.yzzy-api 首页片名完全不同）。
//   不同品牌共享图床的反例：电影天堂与麒麟都用 img.dytt-tupian（idJac=0，确属两家）。
//
// 因此判据 = 同图床 && （id 重合 >= 0.75 或 片名重合 >= 0.9）。
// 只有 id 高度重合（>=0.95）时才允许跨图床合并，兜住换图床的老镜像。
function jac(a, b) {
  const A = new Set(a || []);
  const B = new Set(b || []);
  if (A.size < 10 || B.size < 10) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
function sameBrand(a, b) {
  if (a.isAdult !== b.isAdult) return false;
  const idJ = jac(a.fpIds, b.fpIds);
  const nameJ = jac(a.fpNames, b.fpNames);
  const samePic = !!a.fpPicHost && a.fpPicHost === b.fpPicHost;

  if (samePic) return idJ >= 0.75 || nameJ >= 0.9;
  // 图床不同：只认 id 几乎完全一致的情况（镜像换了图床域名）
  return idJ >= 0.95;
}

// 代表域名：确定性挑选（https > 标准路径 > 无 www > 域名短 > 字母序），不看延迟。
function repScore(r) {
  return [domainScore(r), -r.host.length, r.host];
}
function betterRep(a, b) {
  const sa = repScore(a);
  const sb = repScore(b);
  if (sa[0] !== sb[0]) return sa[0] > sb[0];
  if (sa[1] !== sb[1]) return sa[1] > sb[1];
  return sa[2] < sb[2];
}

const brands = [];
for (const r of byHost.values()) {
  const hit = brands.find((b) => sameBrand(b, r));
  if (!hit) {
    brands.push({ ...r, mirrors: [] });
    continue;
  }
  const keep = betterRep(r, hit) ? r : hit;
  const drop = keep === r ? hit : r;
  keep.mirrors = [...new Set([...(drop.mirrors || []), drop.api])].filter((u) => u !== keep.api);
  // 名称取更「像品牌名」的一条：含中文优先
  if (!/[\u4e00-\u9fa5]/.test(keep.name) && /[\u4e00-\u9fa5]/.test(drop.name)) keep.name = drop.name;
  brands[brands.indexOf(hit)] = keep;
}

// 品牌名归一：拼音/英文名（ikun、jinying、zuidame、baofeng2）在同一个图床下
// 若存在中文名，就采用中文名——图床域名即品牌身份，同一图床的不同端点属于同一品牌。
const picToCnName = new Map();
for (const r of brands) {
  if (!r.fpPicHost) continue;
  if (!/[\u4e00-\u9fa5]/.test(r.name)) continue;
  const cur = picToCnName.get(r.fpPicHost);
  // 取更完整的中文名（长度优先，避免「量子」压过「量子资源」）
  if (!cur || r.name.length > cur.length) picToCnName.set(r.fpPicHost, r.name);
}
for (const r of brands) {
  if (/[\u4e00-\u9fa5]/.test(r.name)) continue;
  const cn = r.fpPicHost && picToCnName.get(r.fpPicHost);
  if (cn) r.name = cn;
}

// 成人源硬剔除：默认不进交付物，单独落盘供审计。
// 「正常站里带伦理片/港台三级这类分区」的综合站不算成人源，仍保留，
// 由 LibreTV 前端的「成人内容过滤」开关在分类层过滤（见 cms-parser 的 ADULT_KEYWORDS）。
const allBrands = brands
  .map(({ fpNames, fpIds, fpPicHost, score, ...rest }) => rest)
  .sort((a, b) => Number(a.isAdult) - Number(b.isAdult) || (b.overseasTotal || 0) - (a.overseasTotal || 0));
const adultDropped = allBrands.filter((r) => r.isAdult);
const final = KEEP_ADULT ? allBrands : allBrands.filter((r) => !r.isAdult);
// 同名去歧义：同品牌的不同内容分片（如「优质资源」有 api.yzzy-api 与 api.1080zyku 两个端点，
// 图床相同但片库不同）必须能区分，否则用户在源列表里看到两条一样的名字无法判断。
// 标签取「去掉常见前缀后的首段域名」：api.yyzy-tv.vip -> yyzy-tv，api.1080zyku.com -> 1080zyku。
const shortTag = (host) => {
  const h = host.replace(/^www\./, '');
  const parts = h.split('.');
  const labels = parts[0] && /^(api|caiji|cj|app|www|m|vip|ok)$/i.test(parts[0]) && parts.length > 2 ? parts.slice(1) : parts;
  return labels[0].replace(/-/g, '');
};
const nameCount = new Map();
for (const r of final) nameCount.set(r.name, (nameCount.get(r.name) || 0) + 1);
for (const r of final) {
  if (nameCount.get(r.name) > 1) r.name = `${r.name}·${shortTag(r.host)}`;
}
// 二次去重：加标签后仍同名（不同域名同一短标签）则退回完整域名
const again = new Map();
for (const r of final) again.set(r.name, (again.get(r.name) || 0) + 1);
for (const r of final) {
  if (again.get(r.name) > 1) r.name = `${r.name}·${r.host}`;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'final-sources.json'), JSON.stringify(final, null, 2));
// 被剔除的成人源只留审计摘要：名称、host、分类规模与成人占比。
// 不保留接口地址与分类名清单——它们不进任何交付文件。
const adultAudit = adultDropped.map((r) => {
  const cls = r.classNames || [];
  const hit = cls.filter((n) => ADULT_TERM.test(n)).length;
  return {
    name: r.name,
    host: r.host,
    classCount: r.classCount,
    adultClassCount: hit,
    adultRatio: cls.length ? Number((hit / cls.length).toFixed(2)) : 0,
    listMs: r.listMs,
    mirrors: (r.mirrors || []).length,
    droppedAt: DATE,
  };
});
fs.writeFileSync(path.join(OUT_DIR, 'adult-dropped.json'), JSON.stringify(adultAudit, null, 2));

const normal = final;
const adult = adultDropped;
const overseasRich = normal.filter((r) => (r.overseasTotal || 0) >= 500);
const dead = results.filter((r) => !r.ok);
const merged = results.filter((r) => r.ok).length - allBrands.length;

console.log(`\n=== 汇总 ===`);
console.log(`候选 ${results.length} / 存活 ${results.filter((r) => r.ok).length} / 品牌去重后 ${allBrands.length}（合并掉 ${merged}）`);
console.log(`交付 ${normal.length} / 剔除成人 ${adult.length} / 死亡 ${dead.length}`);
console.log(`海外片库 >=500 的交付源 ${overseasRich.length} 个`);

// ---------------------------------------------------------------- 报告
const esc = (s) => String(s).replace(/\|/g, '\\|');
const md = [];
md.push(`# 采集源实测报告 ${DATE}\n`);
md.push(`- 候选 ${results.length}，存活 ${results.filter((r) => r.ok).length}，域名 + 品牌两级去重后 **${allBrands.length}**`);
md.push(`- 交付 ${normal.length}，**剔除成人标记源 ${adult.length}**，不可用 ${dead.length}`);
md.push(`- 海外片库 >=500 的交付源：${overseasRich.length}\n`);
md.push(`> 口径：桶值来自 \`{api}?ac=videolist&t=<type_id>&pg=1\` 的 \`total\` 字段。`);
md.push(`> MacCMS 的「电影」通常按类型切（动作片/喜剧片…），地区只在剧集/动漫/综艺上体现，`);
md.push(`> 因此「欧美电影」「日韩电影」两桶在多数站为 0 属于数据事实。\n`);
md.push(`## 交付源（按海外片库降序）\n`);
md.push(`| 名称 | API | 分类数 | 海外片库 | 欧美剧 | 日韩剧 | 港台剧 | 欧美电影 | 日韩电影 | 海外综艺 | 海外动漫 | 延迟 | 镜像 |`);
md.push(`| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`);
for (const r of normal) {
  const b = r.buckets || {};
  md.push(
    `| ${esc(r.name)} | ${esc(r.api)} | ${r.classCount} | ${r.overseasTotal || 0} | ${b['欧美剧'] || 0} | ${b['日韩剧'] || 0} | ${b['港台剧'] || 0} | ${b['欧美电影'] || 0} | ${b['日韩电影'] || 0} | ${b['海外综艺'] || 0} | ${b['海外动漫'] || 0} | ${r.listMs}ms | ${(r.mirrors || []).length} |`,
  );
}
md.push(`\n## 已剔除的成人标记源（不进交付物）\n`);
md.push(`> 只记名称、分类结构与占比用于审计；接口地址不入报告、不入任何交付文件。\n`);
md.push(`| 名称 | 分类数 | 成人分类占比 | 镜像 |`);
md.push(`| --- | ---: | ---: | ---: |`);
for (const r of adult) {
  const cls = r.classNames || [];
  const hit = cls.filter((n) => ADULT_TERM.test(n)).length;
  const ratio = cls.length ? (hit / cls.length).toFixed(2) : '0.00';
  md.push(`| ${esc(r.name)} | ${r.classCount} | ${ratio} | ${(r.mirrors || []).length} |`);
}
md.push(`\n## 不可用\n`);
md.push(`| 名称 | API | 原因 |`);
md.push(`| --- | --- | --- |`);
for (const r of dead) md.push(`| ${esc(r.name)} | ${esc(r.api)} | ${esc(r.err || '未通过')} |`);
fs.writeFileSync(path.join(OUT_DIR, 'report.md'), md.join('\n'));

// ---------------------------------------------------------------- 覆写交付物
if (WRITE) {
  const json = {
    name: `LibreTV 实测可用源清单（${DATE}）`,
    version: 4,
    generatedAt: new Date().toISOString(),
    keywords: KEYWORDS.map(([lang, kw]) => ({ lang, kw })),
    note: '已剔除成人源；overseasTotal 为该源欧美/日韩/港台剧集 + 海外动漫/综艺的条目数合计',
    sources: final.map((r) => {
      const o = { name: r.name, url: r.api };
      if (r.overseasTotal) o.overseasTotal = r.overseasTotal;
      if (r.mirrors && r.mirrors.length) o.mirrors = r.mirrors;
      return o;
    }),
  };
  fs.writeFileSync(path.join(HERE, '..', `libretv-sources-${DATE}.json`), JSON.stringify(json, null, 2));

  // 核心默认源：正常 + 品牌唯一 + 海外片库达标 + 延迟 <= 2500ms，按海外量降序取前 12
  const core = normal
    .filter((r) => (r.overseasTotal || 0) >= 500 && r.listMs <= 2500)
    .slice(0, 12)
    .map((r) => ({ name: r.name, url: r.api }));
  fs.writeFileSync(path.join(HERE, '..', 'default-sources.txt'), JSON.stringify(core));

  console.log(`\n已写入: libretv-sources-${DATE}.json (${final.length}), default-sources.txt (${core.length})`);
}
