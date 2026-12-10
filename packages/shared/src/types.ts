import type { MediaCategory, VodSourceCategory } from './media-category';

// 采集站（Apple CMS 资源站）描述
export interface SourceConfig {
  /** 唯一标识，如 "custom_0"；内置源直接用短名 */
  key: string;
  name: string;
  /** API 根地址，如 https://example.com/api.php/provide/vod */
  url: string;
  /** 可选：详情页根地址（部分源需要爬详情页提取 m3u8） */
  detail?: string;
  isAdult?: boolean;
}

export interface SearchResultItem {
  sourceKey: string;
  sourceName: string;
  vodId: string;
  name: string;
  pic?: string;
  typeName?: string;
  year?: string;
  area?: string;
  remarks?: string;
  /** 自定义源的 API 地址，详情请求需要 */
  sourceUrl?: string;
  isAdult?: boolean;
  /** 是否来自私有 NAS / Alist / WebDAV 私人源 */
  isPrivate?: boolean;
  /** 从文件名/标签推断的画质提示 */
  qualityHint?: string;
  /** 更新时间（ISO 或时间戳字符串） */
  updatedAt?: string;
  /** 私有源直链播放地址（跳过 CMS 详情抓取） */
  directPlayUrl?: string;
  /** AI 聚合搜：该条目命中第几个别名，0 最相关（仅服务端排序使用） */
  matchRank?: number;
}

export interface VideoInfo {
  title?: string;
  cover?: string;
  desc?: string;
  typeName?: string;
  year?: string;
  area?: string;
  director?: string;
  actor?: string;
  remarks?: string;
  sourceKey: string;
  sourceName: string;
  sourceUrl?: string;
}

export interface VideoDetail {
  episodes: string[];
  /** 与 episodes 一一对应的原始集名（第01集 / 先导片 / 预告），用于换源防错集 */
  episodeLabels?: string[];
  /** 同源多线路：vod_play_from 与 vod_play_url 的 $$$ 分段**同步**解析，保留站内备用线路 */
  playRoutes?: Array<{ name: string; episodes: string[]; episodeLabels?: string[] }>;
  videoInfo: VideoInfo;
}

export interface DoubanItem {
  id: string;
  title: string;
  cover: string;
  rating?: string;
  isTv?: boolean;
  /** Bangumi 扩展字段：放送日期（YYYY-MM-DD） */
  air_date?: string;
  /** Bangumi 扩展字段：上游放送星期（1=周一 … 7=周日） */
  air_weekday?: number;
  /** Bangumi 扩展字段：按放送表归桶后的星期（1=周一 … 7=周日） */
  weekday?: number;
  /** Bangumi 扩展字段：简介 */
  summary?: string;
  /** Bangumi 扩展字段：原始日文名 */
  name?: string;
  /** Bangumi 扩展字段：中文名 */
  name_cn?: string;
}

export interface SourceSearchOutcome {
  sourceKey: string;
  ok: boolean;
  list: SearchResultItem[];
  error?: string;
  /** 因超时失败：源可能只是慢，前端以琥珀色区分于真正的失败 */
  timedOut?: boolean;
  /** 该源搜索总耗时（ms），用于健康徽章 */
  ms?: number;
}

// —— 画质（按「源 + 影片」记录） ——

/**
 * 画质记录条目。
 * `height` 为视频高度（像素），undefined 表示探测过但测不出（单码率 m3u8 / 直链）。
 * `from` 区分来源：play 是播放器实测的真实分辨率（权威），probe 是解析 m3u8 推断值。
 */
export interface QualityEntry {
  height?: number;
  from: 'play' | 'probe';
  /**
   * 探测失败原因（如 `HTTP 403`、`请求超时`）。
   * 有值 = 这次压根没探到；无值而 height 也缺失 = 探到了但源站没写画质信息。
   * 两者在 UI 上都显示「未知」，靠这个字段区分出「源站不给」和「我们没够着」。
   */
  error?: string;
  /** 记录时间（epoch ms），用于 LRU 淘汰与失败重试 */
  timestamp: number;
}

/** 画质探测请求条目：源配置 + 影片 ID */
export interface QualityProbeItem {
  source: SourceConfig;
  id: string;
}

/** 画质探测结果；height 缺失代表「测不出」而非失败失败（error 有值时才是失败） */
export interface QualityProbeResult {
  sourceKey: string;
  vodId: string;
  height?: number;
  error?: string;
}

// —— API 响应结构 ——

export interface SearchResponse {
  list: SearchResultItem[];
  failures: { sourceKey: string; error: string; timedOut?: boolean }[];
}

/** /api/search?stream=1 的 NDJSON 事件：逐源推送 + 最终聚合 */
export type SearchStreamEvent =
  | ({ type: 'source' } & SourceSearchOutcome)
  | { type: 'done'; list: SearchResultItem[]; failures: SearchResponse['failures'] };

export interface DoubanResponse {
  items: DoubanItem[];
}

export interface BangumiCalendarDay {
  /** 1=周一 … 7=周日 */
  weekday: number;
  items: DoubanItem[];
}

export interface BangumiCalendarResponse {
  days: BangumiCalendarDay[];
}

// —— 本周更新聚合 ——

export type WeeklyChannel = 'all' | 'tv' | 'anime' | 'movie' | 'variety' | 'short';
/** hot=综合（时效 + 评分 + 多源热度），latest=纯最新，rating=高分，sources=多源 */
export type WeeklySort = 'hot' | 'latest' | 'rating' | 'sources';

export interface WeeklyItem {
  key: string;
  title: string;
  cover: string;
  rating?: string;
  channel: Exclude<WeeklyChannel, 'all'>;
  typeName?: string;
  area?: string;
  remarks?: string;
  updatedAt?: string;
  weekday?: number;
  sourceCount: number;
  origin: 'cms' | 'bangumi' | 'douban';
  sourceKey?: string;
  sourceName?: string;
  sourceDetail?: string;
  vodId?: string;
}

export interface WeeklyDayCounts {
  all: number;
  today: number;
  /** 1..7 */
  days: Record<number, number>;
}

export interface WeeklyResponse {
  items: WeeklyItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  /** 各星期计数（在频道过滤之后、星期过滤之前统计） */
  dayCounts?: WeeklyDayCounts;
}

// —— 动漫中心直连目录（/api/anime） ——

/** 动漫子分类：全部 / 国漫 / 日漫 / 欧美 / 剧场版 / 连载 */
export type AnimeSub = 'all' | 'cn' | 'jp' | 'west' | 'movie' | 'ongoing';
/** 排序：latest=最新更新，hot=热门（多源 + 时效） */
export type AnimeSort = 'latest' | 'hot';

/** 动漫中心单条可播条目（跨源同名聚合后） */
export interface AnimeItem {
  key: string;
  title: string;
  cover: string;
  remarks?: string;
  year?: string;
  area?: string;
  typeName?: string;
  updatedAt?: string;
  /** 命中的播放源数量（同名跨源聚合计数） */
  sourceCount: number;
  sourceKey?: string;
  sourceName?: string;
  vodId?: string;
}

/** 动漫目录的源头统计，用于前端区分「未配置动漫源」与「暂无内容」 */
export interface AnimeSourceStats {
  /** 已启用且非成人的点播源总数 */
  configured: number;
  /** 其中分类为动漫源的专用源数量 */
  anime: number;
  /** 实际返回过动漫条目的源数量 */
  matched: number;
}

export interface AnimeResponse {
  items: AnimeItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  sub: AnimeSub;
  sort: AnimeSort;
  sourceStats: AnimeSourceStats;
}

export interface AuthUserInfo {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  teenMode: boolean;
}

export interface DeviceSessionInfo {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  role: 'admin' | 'member';
  deviceName: string;
  ip: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
  isOwn: boolean;
}

// —— 本站站点公开配置（/api/status 下发） ——

export interface PublicSiteConfig {
  siteName: string;
  siteSubtitle: string;
  siteDescription: string;
  logoUrl: string;
  faviconUrl: string;
  announcementEnabled: boolean;
  announcementText: string;
  announcementType: 'info' | 'warning';
  footerText: string;
  icpRecord: string;
  hideGithubLink: boolean;
  defaultTheme: 'light' | 'dark' | 'system';
  disableContextMenu: boolean;
  allowInputContextMenu: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

export type RegistrationMode = 'closed' | 'invite' | 'approval' | 'open';

export interface AuthStatusResponse {
  /** 服务器是否配置了 PASSWORD 或多账号 */
  passwordRequired: boolean;
  /** 当前会话是否已验证 */
  verified: boolean;
  version: string;
  /** 认证模式：single（单密码 .env 兼容）/ multi（多账户） */
  authMode?: 'single' | 'multi';
  /** 当前登录用户信息 */
  user?: AuthUserInfo | null;
  /** 服务端是否已配置可用 AI 中转站 */
  aiConfigured?: boolean;
  /** 是否允许普通成员自带个人 API Key */
  allowMemberOwnKey?: boolean;
  /** 广告域名黑名单 */
  adBlacklist?: string[];
  /** 部署者通过 DEFAULT_SOURCES 环境变量或后台预置的采集站（未配置时为空数组） */
  defaultSources: SourceConfig[];
  /** 管理员配置的私有 NAS/Alist/WebDAV 私人源（仅下发脱敏元数据，凭据永不下发前端） */
  privateSources?: { key: string; name: string; type: 'alist' | 'webdav'; enabled: boolean }[];
  /** 部署者通过 DEFAULT_LIVE_SOURCES 环境变量或后台预置的直播源（未配置时为空数组） */
  defaultLiveSources: LiveSourceConfig[];
  /** 部署者通过 DEFAULT_SUBSCRIPTIONS 环境变量或后台预置的 SourceList 订阅链接（未配置时为空数组） */
  defaultSubscriptions: { url: string; name?: string; refreshDays?: number }[];
  /** 部署者通过 DEFAULT_RECOMMEND_SOURCE 环境变量指定的首页推荐数据源默认值（未配置时为 null） */
  defaultRecommendSource: 'douban' | 'bangumi' | 'hot-list' | null;
  /** 部署者通过 DEFAULT_IMAGE_MODE 环境变量指定的封面图加载方式默认值（未配置时为 null） */
  defaultImageMode: 'direct' | 'proxy' | null;
  /** 后台统一播放源的只读视图（不含源 URL 与私有密钥） */
  vodSources?: PublicVodSource[];
  /** 后台启用的直播源只读视图 */
  liveSources?: Array<{ key: string; name: string; latencyMs?: number; lastOk?: boolean }>;
  /** 当前生效的站点公告 */
  announcements?: AnnouncementItem[];
  /** 站点公开配置（后台「网站管理」维护） */
  siteConfig?: PublicSiteConfig;
  /** 注册模式：closed / invite / approval / open */
  registrationMode?: RegistrationMode;
  /** 审批模式是否要求填写申请说明 */
  requireReason?: boolean;
}

// —— 直播 / IPTV ——

/** 直播源（M3U 订阅）配置 */
export interface LiveSourceConfig {
  key: string;
  name: string;
  /** M3U 订阅地址 */
  url: string;
  /** 可选：XMLTV 节目单地址 */
  epg?: string;
}

/** 单个直播频道（由 M3U 解析得到） */
export interface LiveChannel {
  /** tvg-id 优先，缺失时由 URL 生成的稳定短 id */
  id: string;
  name: string;
  url: string;
  logo?: string;
  group?: string;
  tvgId?: string;
  /** M3U 的 tvg-name 属性（原始台名） */
  rawName?: string;
}

export interface LivePlaylistResponse {
  /** 订阅名（M3U 无名时为空） */
  name?: string;
  channels: LiveChannel[];
  groups: string[];
}

/** 单条节目单条目（XMLTV programme） */
export interface EpgProgram {
  channelId: string;
  /** epoch ms */
  start: number;
  /** epoch ms */
  stop: number;
  title: string;
  desc?: string;
}

export interface LiveEpgResponse {
  channelId: string;
  current?: EpgProgram;
  next?: EpgProgram;
  programs: EpgProgram[];
}

// —— 数据源订阅 ——

/** 订阅条目未被导入（跳过）的原因分类 */
export type SubscriptionSkipReason =
  /** Spider 类站点（csp_* / jar / js / py），需 TVBOX 引擎才能运行 */
  | 'spider'
  /** 仅提供 XML 接口或不支持的类型 */
  | 'xml'
  /** 站点自身标记为不可搜索（本站只有搜索入口，导入后无法使用） */
  | 'unsearchable'
  /** 直播源不是 M3U 播放列表（如 txt 频道列表、单仓 JSON） */
  | 'nonM3uLive'
  /** 接口目录条目自身标记 enabled: false（发布者主动停用，不是异常） */
  | 'disabled'
  /** 地址非法、非 http(s) 或未通过服务端公网校验 */
  | 'invalidUrl';

/** 订阅解析统计：说明跳过与截断情况，用于导入结果提示 */
export interface SubscriptionParseStats {
  /** 识别出的订阅格式 */
  format: 'libretv' | 'tvbox' | 'source-catalog';
  /** 被跳过的条目总数 */
  skipped: number;
  /** 跳过原因分类计数 */
  skippedByReason: Partial<Record<SubscriptionSkipReason, number>>;
  /** 被跳过条目的名称示例（最多 3 个），便于用户定位 */
  skippedSamples?: string[];
  /** 因超出数量上限被截断的条目数 */
  truncated: number;
}

/**
 * 远程订阅解析结果。
 * `sources` 为点播源（Apple CMS 采集站），`liveSources` 为直播源（M3U + 可选 EPG）。
 * 兼容三种订阅格式：LibreTV-SourceList JSON、TVBOX 配置 JSON（`sites` / `lives`）、
 * 接口目录（裸数组 `{name, baseUrl, enabled}`，仅点播）。
 * 老格式订阅只有 `sources`，此时 `liveSources` 为空数组。
 */
export interface SourceListPayload {
  /** 订阅列表自带名称 */
  name?: string;
  sources: Omit<SourceConfig, 'key'>[];
  liveSources: Omit<LiveSourceConfig, 'key'>[];
  /** 解析统计（格式、跳过与截断），老数据可能缺失 */
  stats?: SubscriptionParseStats;
}

// —— v4.0 后台唯一真相源 ——

/** 后台播放源管理模型（敏感凭据仅服务端持有，永不进入此接口） */
export interface AdminVodSource extends SourceConfig {
  category: VodSourceCategory;
  tags: string[];
  /** 1~100，越大越优先 */
  weight: number;
  enabled: boolean;
  autoDisabled?: boolean;
  autoDisabledReason?: string;
  /** 自动熔断前的权重，供半开恢复时原样还原 */
  autoDisabledPreviousWeight?: number;
  aiClassified?: boolean;
  aiConfidence?: number;
  aiSummary?: string;
  healthScore: number;
  latencyMs?: number;
  lastCheckedAt?: number;
  lastOk?: boolean;
  failStreak?: number;
  lastError?: string;
  samplePlayable?: boolean;
}

/** 下发到前端的播放源只读视图：不含任何私有密钥或完整凭据 */
export interface PublicVodSource {
  key: string;
  name: string;
  category: VodSourceCategory;
  tags: string[];
  weight: number;
  healthScore: number;
  latencyMs?: number;
  isAdult: boolean;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  content: string;
  level: 'info' | 'update' | 'warning';
  displayMode: 'banner' | 'modal' | 'both';
  pinned: boolean;
  enabled: boolean;
  startsAt?: number;
  endsAt?: number;
  versionTag?: string;
  createdAt: number;
  updatedAt: number;
}

export type DanmakuProviderType = 'dandan-compat' | 'direct-template' | 'xml-url' | 'zxz-danmuku';

/** 弹幕源配置（含服务端专用凭据字段，前端只接收 PublicDanmakuProvider 视图） */
export interface DanmakuProvider {
  id: string;
  name: string;
  type: DanmakuProviderType;
  url: string;
  appId?: string;
  appSecretEncrypted?: string;
  appSecretMasked?: string;
  headers?: Record<string, string>;
  priority: number;
  enabled: boolean;
  lastCheckedAt?: number;
  lastOk?: boolean;
  lastCount?: number;
  latencyMs?: number;
  lastError?: string;
}

// —— AI 场景化调用协议 ——

export type AiScene =
  | 'companion'
  | 'recommend'
  | 'search_intent'
  | 'source_classify'
  | 'library_insight';

export interface AiChatContext {
  title?: string;
  year?: string;
  type?: string;
  episode?: number;
  totalEpisodes?: number;
  antiSpoiler?: boolean;
  query?: string;
  stats?: Record<string, string | number>;
  sourceNames?: string[];
  categories?: string[];
  targetLang?: string;
  subtitleLines?: string[];
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatRequest {
  scene: AiScene;
  messages: AiChatMessage[];
  context?: AiChatContext;
  stream?: boolean;
  relayId?: string;
}

export interface AiJailbreakResult {
  blocked: boolean;
  reason?: string;
}

/** AI 搜索意图解析结果（scene: search_intent，服务端只信任白名单字段） */
export interface AiSearchIntent {
  name: string;
  aliases: string[];
  categories: MediaCategory[];
  sourceCategories: VodSourceCategory[];
}

/** 播放源 AI 分类建议（scene: source_classify） */
export interface SourceClassificationSuggestion {
  key: string;
  name: string;
  originalCategory: VodSourceCategory;
  category: VodSourceCategory;
  confidence: number;
  tags: string[];
  summary: string;
  /** 分类依据来自服务端 AI 中转站或内置启发式规则 */
  source: 'ai' | 'heuristic';
}

/** 后台自动巡检策略（管理员可动态调整，立即生效） */
export interface SourceMonitorConfig {
  enabled: boolean;
  intervalMinutes: 15 | 30 | 60 | 180 | 360;
  failThreshold: number;
  deepProbeM3u8: boolean;
  autoRecover: boolean;
}

/** 最近 20 条巡检快照 */
export interface SourceMonitorRecord {
  at: number;
  durationMs: number;
  checked: number;
  ok: number;
  failed: number;
  disabled: number;
  recovered: number;
  avgLatencyMs?: number;
}

export type MediaCategoryLike = MediaCategory | 'all';
export type VodSourceCategoryLike = VodSourceCategory | 'all';
