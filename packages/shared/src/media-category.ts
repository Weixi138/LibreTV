/** 后台播放源的六类细分模型。旧数据中的 'vod' 由服务端自动迁移为 'general'。 */
export type VodSourceCategory =
  | 'general'
  | 'movie_tv'
  | 'anime'
  | 'short'
  | 'variety_doc'
  | 'private';

export const VOD_SOURCE_CATEGORIES: readonly VodSourceCategory[] = [
  'general',
  'movie_tv',
  'anime',
  'short',
  'variety_doc',
  'private',
];

export const VOD_SOURCE_CATEGORY_LABELS: Record<VodSourceCategory, string> = {
  general: '综合源',
  movie_tv: '影视源',
  anime: '动漫源',
  short: '短剧源',
  variety_doc: '综艺纪录片',
  private: '私有库',
};

/** 旧分类值平滑迁移，未知值统一回落综合源 */
export function normalizeVodSourceCategory(value: unknown): VodSourceCategory {
  if (value === 'vod' || value === 'movie' || value === 'tv') return 'movie_tv';
  if (typeof value === 'string' && (VOD_SOURCE_CATEGORIES as readonly string[]).includes(value)) {
    return value as VodSourceCategory;
  }
  return 'general';
}

/** 搜索结果的六类标准内容分类 */
export type MediaCategory = 'movie' | 'tv' | 'anime' | 'variety' | 'documentary' | 'short';

const ANIME_WORDS = ['动漫', '动画', '番剧', '国漫', '日漫', '剧场版', 'ova', 'anime', '卡通', '儿童'];
const SHORT_WORDS = ['短剧', '微短剧', '竖屏', '快手', '抖音', 'mini drama'];
const VARIETY_WORDS = ['综艺', '真人秀', '晚会', '脱口秀', '访谈'];
const DOC_WORDS = ['纪录', '纪录片', 'doc', '自然', '科普'];
const TV_WORDS = ['电视剧', '国产剧', '欧美剧', '日韩剧', '港剧', '美剧', '韩剧', '连续剧', '剧集'];
const MOVIE_WORDS = ['电影', '院线', '动作片', '喜剧片', '爱情片', '科幻片', '恐怖片', 'movie'];

function includesAny(haystack: string, words: string[]): boolean {
  return words.some((word) => haystack.includes(word));
}

/**
 * 将采集站五花八门的 type_name / remarks 归一为标准内容分类。
 * 纯函数，零 Node/DOM 依赖，前后端共用。
 */
export function normalizeMediaCategory(
  typeName?: string,
  remarks?: string,
  sourceCategory?: VodSourceCategory
): MediaCategory {
  const text = `${typeName ?? ''} ${remarks ?? ''}`.toLowerCase();

  if (sourceCategory === 'anime' || includesAny(text, ANIME_WORDS)) return 'anime';
  if (sourceCategory === 'short' || includesAny(text, SHORT_WORDS)) return 'short';
  if (includesAny(text, DOC_WORDS)) return 'documentary';
  if (includesAny(text, VARIETY_WORDS)) return 'variety';
  if (includesAny(text, TV_WORDS)) return 'tv';
  if (includesAny(text, MOVIE_WORDS)) return 'movie';
  if (sourceCategory === 'movie_tv') return 'movie';
  return 'movie';
}
