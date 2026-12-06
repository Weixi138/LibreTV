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

/** 旧分类值平滑迁移：历史 'vod' 统一归为综合源，未知值同样回落综合源 */
export function normalizeVodSourceCategory(value: unknown): VodSourceCategory {
  if (value === 'movie' || value === 'tv') return 'movie_tv';
  if (typeof value === 'string' && (VOD_SOURCE_CATEGORIES as readonly string[]).includes(value)) {
    return value as VodSourceCategory;
  }
  return 'general';
}

/** 搜索结果的六类标准内容分类 */
export type MediaCategory = 'movie' | 'tv' | 'anime' | 'variety' | 'documentary' | 'short';

export const MEDIA_CATEGORIES: readonly MediaCategory[] = [
  'movie',
  'tv',
  'anime',
  'variety',
  'documentary',
  'short',
];

export const MEDIA_CATEGORY_LABELS: Record<MediaCategory, string> = {
  movie: '电影',
  tv: '电视剧',
  anime: '动漫',
  variety: '综艺',
  documentary: '纪录片',
  short: '短剧',
};

const ANIME_WORDS = [
  '动漫', '动画', '番剧', '国漫', '日漫', '日韩动漫', '剧场版', 'OVA', 'anime',
  'cartoon', '卡通', '儿童动画', '二次元', '漫威动画',
];
const SHORT_WORDS = ['短剧', '微短剧', '竖屏', '竖剧', '快手', '抖音', 'mini drama', 'short drama'];
const DOC_WORDS = ['纪录片', '纪录', 'documentary', 'doc', '自然', '科普', '人文', '百科', '探索'];
const VARIETY_WORDS = ['综艺', '真人秀', '晚会', '脱口秀', '访谈', '选秀', '喜剧大赛'];
const TV_WORDS = [
  '电视剧', '国产剧', '欧美剧', '日韩剧', '港剧', '美剧', '韩剧', '日剧', '泰剧',
  '连续剧', '剧集', 'tv series', '家庭伦理', '悬疑剧',
];
const MOVIE_WORDS = [
  '电影', '院线', '动作片', '喜剧片', '爱情片', '科幻片', '恐怖片', '犯罪片',
  '战争片', '剧情片', '动画片电影', 'movie', 'film',
];

function includesAny(haystack: string, words: string[]): boolean {
  return words.some((word) => haystack.includes(word));
}

/**
 * 将采集站五花八门的 type_name / remarks 归一为标准内容分类。
 * 播放源自身分类只作为弱提示，type_name 与备注中的精确关键词优先。
 * 纯函数，零 Node/DOM 依赖，前后端共用。
 */
export function normalizeMediaCategory(
  typeName?: string,
  remarks?: string,
  sourceCategory?: VodSourceCategory
): MediaCategory {
  const text = `${typeName ?? ''} ${remarks ?? ''}`.toLowerCase();

  if (sourceCategory === 'short' && !includesAny(text, ANIME_WORDS)) return 'short';
  if (sourceCategory === 'anime' && !includesAny(text, SHORT_WORDS)) return 'anime';

  if (includesAny(text, SHORT_WORDS)) return 'short';
  if (includesAny(text, ANIME_WORDS)) return 'anime';
  if (includesAny(text, DOC_WORDS)) return 'documentary';
  if (includesAny(text, VARIETY_WORDS)) return 'variety';
  if (includesAny(text, TV_WORDS)) return 'tv';
  if (includesAny(text, MOVIE_WORDS)) return 'movie';
  if (sourceCategory === 'variety_doc') return 'variety';
  if (sourceCategory === 'short') return 'short';
  if (sourceCategory === 'anime') return 'anime';
  return 'movie';
}
