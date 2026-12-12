import { toSimplifiedChinese } from '@libretv/shared/title-normalize';

export interface AiRecommendationCard {
  title: string;
  reason: string;
  rating?: string;
}

export interface QuickCommandItem {
  id: string;
  label: string;
  subtitle: string;
  keywords: string[];
  action: 'theme' | 'settings' | 'downloads' | 'history' | 'route';
  href?: string;
}

/**
 * 轻量模糊匹配（支持繁简归一 + 连续子串加权 + 顺序子序列匹配）。
 */
export function fuzzyMatch(query: string, target: string): { matched: boolean; score: number } {
  const q = toSimplifiedChinese(query.trim()).toLowerCase();
  const t = toSimplifiedChinese(target.trim()).toLowerCase();
  if (!q) return { matched: true, score: 0 };
  if (!t) return { matched: false, score: 0 };

  if (t === q) return { matched: true, score: 100 };
  const idx = t.indexOf(q);
  if (idx === 0) return { matched: true, score: 90 };
  if (idx > 0) return { matched: true, score: 75 - Math.min(20, idx) };

  // 字符顺序子序列匹配
  let qi = 0;
  let gaps = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++;
    } else if (qi > 0) {
      gaps++;
    }
  }
  if (qi === q.length) {
    return { matched: true, score: Math.max(20, 60 - gaps) };
  }
  return { matched: false, score: 0 };
}

/**
 * 判断输入是否像自然语言选片描述（触发 AI 选片提示/模式）。
 */
export function looksLikeNaturalLanguageQuery(query: string): boolean {
  const q = query.trim();
  if (q.length < 6) return false;
  if (/[?？]$/.test(q)) return true;
  return /(想看|推荐|类似|有没有|一部|那种|风格|治愈|烧脑|催泪|搞笑|下饭|适合|像.+一样|帮我找)/.test(q);
}

/**
 * 从 AI 流式/完整回复中提取结构化推荐卡片：
 * 约定格式：`- 《片名》 | 评分: 8.8 | 一句话推荐理由`
 * 同时兼容常见 Markdown 列表格式兜底解析。
 */
export function parseAiRecommendations(rawText: string): AiRecommendationCard[] {
  if (!rawText) return [];
  const lines = rawText.split(/\r?\n/);
  const cards: AiRecommendationCard[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 优先匹配标准管道格式：- 《片名》 | 评分: 8.8 | 理由
    const pipeMatch = line.match(
      /^(?:[-*•]|\d+[.)、])\s*[《「*]*([^》」*|\n]+?)[》」*]*\s*\|\s*(?:评分[:：]?\s*([0-9.]+|暂无))?\s*\|\s*(.+)$/
    );
    if (pipeMatch) {
      const title = pipeMatch[1].trim();
      const rating = pipeMatch[2] && /^[0-9.]+$/.test(pipeMatch[2]) ? pipeMatch[2] : undefined;
      const reason = pipeMatch[3].trim();
      if (title && !seen.has(title)) {
        seen.add(title);
        cards.push({ title, rating, reason });
      }
      continue;
    }

    // 兜底匹配：`1. **片名**（8.8）- 理由` 或 `- 《片名》：理由`
    const fallbackMatch = line.match(
      /^(?:[-*•]|\d+[.)、])\s*(?:《([^》]+)》|\*\*([^*]+)\*\*)\s*(?:[（(](?:豆瓣\s*)?([0-9.]+)[)）])?\s*[:：\-—]?\s*(.*)$/
    );
    if (fallbackMatch) {
      const title = (fallbackMatch[1] || fallbackMatch[2] || '').trim();
      const rating = fallbackMatch[3]?.trim();
      const reason = (fallbackMatch[4] || '符合你的观影偏好').trim();
      if (title && title.length <= 40 && !seen.has(title)) {
        seen.add(title);
        cards.push({ title, rating, reason });
      }
    }
  }

  return cards.slice(0, 6);
}

export function buildQuickCommands(isAdmin: boolean): QuickCommandItem[] {
  const items: QuickCommandItem[] = [
    {
      id: 'cmd-theme',
      label: '切换外观主题（浅色 / 暗色 / 跟随系统）',
      subtitle: '主题切换',
      keywords: ['主题', '暗色', '浅色', '夜间', 'theme', 'dark', 'light'],
      action: 'theme',
    },
    {
      id: 'cmd-discover',
      label: '前往分类与本周更新',
      subtitle: '多维筛选 · 追更日历',
      keywords: ['分类', '本周更新', '追更', 'discover', '日历'],
      action: 'route',
      href: '/discover',
    },
    {
      id: 'cmd-library',
      label: '进入我的片库',
      subtitle: '在看 · 想看 · 已看 · 观影统计',
      keywords: ['片库', '收藏', '追剧', 'library'],
      action: 'route',
      href: '/library',
    },
    {
      id: 'cmd-live',
      label: '前往电视直播',
      subtitle: 'IPTV 频道与 EPG 节目单',
      keywords: ['直播', '电视', 'iptv', 'live', 'cctv'],
      action: 'route',
      href: '/live',
    },
    {
      id: 'cmd-shorts',
      label: '进入短剧专场',
      subtitle: '竖屏沉浸短剧连播',
      keywords: ['短剧', 'shorts', '竖屏'],
      action: 'route',
      href: '/shorts',
    },
    {
      id: 'cmd-history',
      label: '查看观看历史',
      subtitle: '快速续播上次进度',
      keywords: ['历史', '记录', 'history'],
      action: 'history',
    },
    {
      id: 'cmd-downloads',
      label: '打开离线下载管理',
      subtitle: '查看缓存与下载队列',
      keywords: ['下载', '离线', 'download'],
      action: 'downloads',
    },
    {
      id: 'cmd-settings',
      label: '打开源与系统设置',
      subtitle: '管理点播源、订阅与偏好',
      keywords: ['设置', '源管理', '订阅', 'settings'],
      action: 'settings',
    },
  ];

  if (isAdmin) {
    items.push({
      id: 'cmd-admin',
      label: '进入管理员后台 /admin',
      subtitle: '影视源池 · AI 中转站 · 成员权限',
      keywords: ['后台', '管理', 'admin', 'ai', 'nas', 'alist'],
      action: 'route',
      href: '/admin',
    });
  }

  return items;
}
