import type { QualityEntry, SearchResultItem } from './types';
import { qualityKey } from './quality';

/**
 * 常见影视繁简转换映射表（无需引入体积庞大的外部词库，覆盖高频繁简字）。
 */
const TRAD_TO_SIMP: Record<string, string> = {
  戰: '战', 國: '国', 風: '风', 雲: '云', 龍: '龙', 夢: '梦', 愛: '爱', 劇: '剧',
  錄: '录', 華: '华', 語: '语', 東: '东', 亞: '亚', 記: '记', 傳: '传', 說: '说',
  劍: '剑', 俠: '侠', 滅: '灭', 進: '进', 擊: '击', 蓮: '莲', 慶: '庆', 餘: '余',
  續: '续', 編: '编', 號: '号', 隊: '队', 長: '长', 開: '开', 關: '关', 門: '门',
  間: '间', 時: '时', 機: '机', 電: '电', 視: '视', 頻: '频', 線: '线', 網: '网',
  終: '终', 結: '结', 無: '无', 雙: '双', 萬: '万', 與: '与', 為: '为', 這: '这',
  個: '个', 們: '们', 來: '来', 後: '后', 裏: '里', 邊: '边', 頭: '头', 發: '发',
  現: '现', 實: '实', 體: '体', 學: '学', 會: '会', 見: '见', 觀: '观', 聽: '听',
  話: '话', 詩: '诗', 詞: '词', 畫: '画', 書: '书', 寫: '写', 讀: '读', 點: '点',
  處: '处', 過: '过', 還: '还', 遠: '远', 達: '达', 選: '选', 連: '连', 運: '运',
  動: '动', 變: '变', 響: '响', 樂: '乐', 歡: '欢', 難: '难', 離: '离', 歸: '归',
  歲: '岁', 曆: '历', 經: '经', 紀: '纪', 綠: '绿', 紅: '红', 藍: '蓝', 銀: '银',
  鐵: '铁', 銅: '铜', 島: '岛', 鎮: '镇', 莊: '庄', 園: '园', 館: '馆', 廳: '厅',
  場: '场', 樓: '楼', 橋: '桥', 車: '车', 飛: '飞', 鳥: '鸟', 魚: '鱼', 獵: '猎',
  殺: '杀', 醫: '医', 師: '师', 偵: '侦', 盜: '盗', 賊: '贼', 聖: '圣', 靈: '灵',
  異: '异', 際: '际', 毀: '毁', 贖: '赎', 惡: '恶', 獸: '兽', 蟲: '虫', 蒼: '苍',
  曉: '晓', 黃: '黄', 晝: '昼', 陰: '阴', 陽: '阳', 乾: '干', 驚: '惊', 懸: '悬',
  絕: '绝', 願: '愿', 戀: '恋', 緣: '缘', 親: '亲', 寶: '宝', 貝: '贝', 兒: '儿',
  孫: '孙', 爺: '爷', 媽: '妈', 敵: '敌', 軍: '军', 獄: '狱', 氣: '气', 強: '强',
  勝: '胜', 敗: '败', 爭: '争', 傑: '杰', 麗: '丽', 醜: '丑', 虛: '虚', 覺: '觉',
  鄉: '乡', 級: '级', 課: '课', 業: '业', 職: '职', 商: '商', 鋪: '铺', 廠: '厂',
  藥: '药', 槍: '枪', 砲: '炮', 彈: '弹', 艦: '舰', 裝: '装', 鳳: '凤', 鶴: '鹤',
  鷹: '鹰', 獅: '狮', 貓: '猫', 馬: '马', 豬: '猪', 雞: '鸡', 鴨: '鸭', 鵝: '鹅',
  龜: '龟', 樹: '树', 葉: '叶', 霧: '雾', 聲: '声', 觸: '触', 憶: '忆', 懷: '怀',
  擁: '拥', 淚: '泪', 傷: '伤', 鹹: '咸', 濃: '浓', 溫: '温', 涼: '凉', 濁: '浊',
  淨: '净', 潔: '洁', 純: '纯', 雜: '杂', 亂: '乱', 齊: '齐', 對: '对', 錯: '错',
  義: '义', 禮: '礼', 誠: '诚', 謙: '谦', 讓: '让', 驕: '骄', 貪: '贪', 禪: '禅',
  隱: '隐', 檔: '档', 謎: '谜', 團: '团', 圓: '圆', 滿: '满', 殘: '残', 縫: '缝',
  補: '补', 築: '筑', 創: '创', 賞: '赏', 評: '评', 論: '论', 談: '谈', 講: '讲',
  報: '报', 導: '导', 員: '员', 監: '监', 製: '制', 調: '调', 臺: '台',
  灣: '湾', 滬: '沪', 韓: '韩', 歐: '欧', 緬: '缅',
  粵: '粤', 刪: '删', 減: '减', 搶: '抢', 預: '预', 總: '总',
};

export function toSimplifiedChinese(text: string): string {
  if (!text) return '';
  let out = '';
  for (const ch of text) {
    out += TRAD_TO_SIMP[ch] ?? ch;
  }
  return out;
}

const CHINESE_NUM_MAP: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseChineseNum(raw: string): number | undefined {
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  if (raw in CHINESE_NUM_MAP) return CHINESE_NUM_MAP[raw];
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(raw)) {
    const [t, u] = raw.split('十');
    const tens = t ? (CHINESE_NUM_MAP[t] ?? 1) : 1;
    const units = u ? (CHINESE_NUM_MAP[u] ?? 0) : 0;
    return tens * 10 + units;
  }
  return undefined;
}

/** 括号内的画质/版本/年份噪声 */
const BRACKET_NOISE_RE = /[[(（【](?:[^\]）)】]*(?:4k|2160p|1080p|720p|hd|bd|tc|ts|hdr|hevc|dv|uhd|国语|粤语|中字|双语|未删减|抢先|完结|更新|全集|高清|蓝光|\d{4}))[\])）】]/gi;
const TRAILING_NOISE_RE = /\s*(?:4k|2160p|1080p|720p|bd高清|hd中字|hd高清|tc清晰|抢先版|未删减版|国语版|粤语版|完整版|蓝光版|hdr|hevc|uhd)\s*$/gi;
const YEAR_BRACKET_RE = /[[(（【]((?:19|20)\d{2})[\])）】]/g;

export interface NormalizedTitleInfo {
  /** 清洗去噪后的展示片名 */
  cleanTitle: string;
  /** 提取到的年份（如有） */
  year?: string;
  /** 提取到的季数/部数（如有） */
  season?: number;
  /** 用于同片归并的稳定规范化 Key */
  canonicalKey: string;
}

/**
 * 清洗片名、提取年份与季数，并生成用于跨源聚合的 canonicalKey：
 * - 繁简统一（慶餘年 -> 庆余年）
 * - 剥离 `[4K]` `(2024)` `BD高清` `未删减版` 等后缀噪声
 * - 季数归一：`第二季` / `第2季` / `Season 2` / `S02` / `第二部` / `2` 统一归为 `::s2`
 */
export function normalizeMediaTitle(rawTitle: string): NormalizedTitleInfo {
  const simplified = toSimplifiedChinese((rawTitle || '').trim());
  let extractedYear: string | undefined;

  let working = simplified.replace(YEAR_BRACKET_RE, (_, y: string) => {
    if (!extractedYear) extractedYear = y;
    return '';
  });

  working = working.replace(BRACKET_NOISE_RE, '').replace(TRAILING_NOISE_RE, '').trim();

  let season: number | undefined;
  let base = working;

  const seasonPatterns: RegExp[] = [
    /^(.+?)\s*第\s*([0-9]+|[一二三四五六七八九十两]+)\s*[季部]\s*$/i,
    /^(.+?)\s*(?:season|s)\s*0*([0-9]+)\s*$/i,
    /^(.+?)\s+([0-9]{1,2})\s*$/,
    /^(.+?[\u4e00-\u9fff])([2-9])\s*$/,
  ];

  for (const re of seasonPatterns) {
    const m = working.match(re);
    if (m && m[1] && m[2]) {
      const parsed = parseChineseNum(m[2]);
      if (parsed && parsed >= 1 && parsed <= 30) {
        base = m[1].trim();
        season = parsed;
        break;
      }
    }
  }

  const core = base
    .toLowerCase()
    .replace(/[\s\-_:：·•.。,，!！?？'"“”‘’()（）[\]【】/\\]+/g, '');

  const cleanTitle = working || simplified;
  const canonicalKey = season && season > 1 ? `${core}::s${season}` : core;

  return {
    cleanTitle,
    year: extractedYear,
    season,
    canonicalKey: canonicalKey || cleanTitle.toLowerCase(),
  };
}

/**
 * 评估封面图 URL 质量，用于「高清封面洗白」：
 * - 过滤空值与已知占位图
 * - 优先选择 HTTPS、豆瓣/TMDB/Bangumi 等无水印高清图源
 * - 惩罚明显低清缩略图（thumb / small / w=100 / watermark）
 */
export function scorePosterUrl(url?: string): number {
  if (!url) return -1;
  const u = url.trim();
  if (!u || !/^https?:\/\//i.test(u)) return -1;
  const lower = u.toLowerCase();
  if (/nopic|noimg|default\.|placeholder|err\.jpg|404\.png/.test(lower)) return -10;

  let score = 10;
  if (lower.startsWith('https://')) score += 5;
  if (/doubanio\.com|tmdb\.org|themoviedb\.org|lain\.bgm\.tv|bgm\.tv/.test(lower)) score += 30;
  if (/l_ratio_poster|original|w500|w780|large/.test(lower)) score += 10;
  if (/thumb|_s\.|small|w=100|w=120|watermark|mac_pic|vod_pic/.test(lower)) score -= 8;
  return score;
}

export function pickBestPoster(items: Pick<SearchResultItem, 'pic'>[]): string | undefined {
  let bestUrl: string | undefined;
  let bestScore = -Infinity;
  for (const item of items) {
    const score = scorePosterUrl(item.pic);
    if (score > bestScore && item.pic) {
      bestScore = score;
      bestUrl = item.pic;
    }
  }
  return bestScore > -10 ? bestUrl : items.find((i) => i.pic)?.pic;
}

export type QualityTier = 'all' | '4k' | '1080p' | '720p';
export type SearchSortMode = 'smart' | 'quality' | 'speed' | 'latest';

export function inferQualityTierFromText(text?: string): '4k' | '1080p' | '720p' | undefined {
  if (!text) return undefined;
  const t = text.toUpperCase();
  if (/(4K|2160P|UHD|蓝光|REMUX|HDR)/.test(t)) return '4k';
  if (/(1080P|FHD|超清|1080)/.test(t)) return '1080p';
  if (/(720P|HD|高清)/.test(t)) return '720p';
  return undefined;
}

export function getItemQualityHeight(
  item: SearchResultItem,
  qualities: Record<string, QualityEntry>
): number {
  const probed = qualities[qualityKey(item.sourceKey, item.vodId)]?.height;
  if (probed && probed > 0) return probed;
  const hinted = inferQualityTierFromText(`${item.qualityHint ?? ''} ${item.remarks ?? ''} ${item.name ?? ''}`);
  if (hinted === '4k') return 2160;
  if (hinted === '1080p') return 1080;
  if (hinted === '720p') return 720;
  return 0;
}

export function matchesQualityTier(
  items: SearchResultItem[],
  tier: QualityTier,
  qualities: Record<string, QualityEntry>
): boolean {
  if (tier === 'all') return true;
  const minHeight = tier === '4k' ? 1800 : tier === '1080p' ? 900 : 600;
  return items.some((item) => getItemQualityHeight(item, qualities) >= minHeight);
}

/** 从备注文本估算更新集数（用于「更新最新」排序） */
export function extractLatestEpisodeScore(remarks?: string): number {
  if (!remarks) return 0;
  const m = remarks.match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}
