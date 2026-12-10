'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { useAppStore } from '@/lib/store';
import { useAuth } from './auth';
import { useTheme } from './theme';
import { Icon, type IconName } from './icon';
import { useToast } from './toast';
import { requestShowDownloadManager } from './download-manager';
import {
  buildQuickCommands,
  fuzzyMatch,
  looksLikeNaturalLanguageQuery,
  parseAiRecommendations,
  type AiRecommendationCard,
  type QuickCommandItem,
} from '@/lib/command-palette';
import { buildWatchUrl, cn } from '@/lib/utils';

const OPEN_CMDK_EVENT = 'libretv:open-command-palette';

export function openCommandPalette(initialQuery?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_CMDK_EVENT, { detail: { query: initialQuery ?? '' } }));
}

interface PaletteRow {
  id: string;
  section: 'search' | 'local' | 'command';
  icon: IconName;
  title: string;
  subtitle?: string;
  badge?: string;
  onSelect: () => void;
}

/**
 * 全局命令板外壳：常驻监听快捷键，但面板主体（及其 useLiveQuery）
 * 只在打开时挂载——关闭状态下不再后台订阅 IndexedDB。
 */
export function CommandPalette({
  onOpenSettings,
  onOpenHistory,
}: {
  onOpenSettings?: () => void;
  onOpenHistory?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpenEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ query?: string }>).detail;
      if (detail?.query !== undefined) {
        setInitialQuery(detail.query);
      }
      setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_CMDK_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_CMDK_EVENT, onOpenEvent);
    };
  }, []);

  if (!open) return null;
  return (
    <CommandPaletteBody
      initialQuery={initialQuery}
      onClose={close}
      onOpenSettings={onOpenSettings}
      onOpenHistory={onOpenHistory}
    />
  );
}

function CommandPaletteBody({
  initialQuery,
  onClose,
  onOpenSettings,
  onOpenHistory,
}: {
  initialQuery: string;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenHistory?: () => void;
}) {
  const router = useRouter();
  const { user, aiConfigured } = useAuth();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const liveRecent = useAppStore((s) => s.liveRecent);

  const [query, setQuery] = useState(initialQuery);
  const [aiMode, setAiMode] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiRawText, setAiRawText] = useState('');
  const [aiError, setAiError] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 面板打开期间才存在的订阅：关闭即随组件卸载，不在后台常驻
  const historyList = useLiveQuery(() => db.history.orderBy('timestamp').reverse().limit(30).toArray(), [], []);
  const searchHist = useLiveQuery(() => db.searchHistory.orderBy('timestamp').reverse().limit(10).toArray(), [], []);

  const close = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);

  useEffect(() => {
    setActiveIndex(0);
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
    return () => clearTimeout(t);
  }, []);

  const goSearch = useCallback(
    (keyword: string) => {
      const q = keyword.trim().slice(0, 100);
      if (!q) return;
      close();
      router.push(`/?s=${encodeURIComponent(q)}`, { scroll: false });
      db.searchHistory.put({ text: q, timestamp: Date.now() }).catch(() => {});
    },
    [close, router]
  );

  const runAiRecommend = useCallback(
    async (promptText?: string) => {
      const text = (promptText ?? query).trim();
      if (!text) {
        toast('请输入你想看的影片风格或描述', 'info');
        return;
      }
      setAiMode(true);
      setAiLoading(true);
      setAiError('');
      setAiRawText('');
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            stream: true,
            scene: 'recommend',
            context: { query: text },
            messages: [{ role: 'user', content: text }],
          }),
        });

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `AI 请求失败 (${res.status})`);
        }

        if (!res.body) throw new Error('未收到流式响应');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let acc = '';

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
              };
              const chunk = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content ?? '';
              if (chunk) {
                acc += chunk;
                setAiRawText(acc);
              }
            } catch {
              // 忽略非 JSON SSE 行
            }
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setAiError(err instanceof Error ? err.message : 'AI 选片请求失败');
      } finally {
        setAiLoading(false);
      }
    },
    [query, toast]
  );

  const aiCards: AiRecommendationCard[] = useMemo(() => parseAiRecommendations(aiRawText), [aiRawText]);

  const executeCommand = useCallback(
    (cmd: QuickCommandItem) => {
      close();
      if (cmd.action === 'route' && cmd.href) {
        router.push(cmd.href);
        return;
      }
      if (cmd.action === 'theme') {
        const order: Array<'light' | 'dark' | 'system'> = ['light', 'dark', 'system'];
        const next = order[(order.indexOf(theme) + 1) % order.length];
        setTheme(next);
        toast(`已切换为${next === 'light' ? '浅色画廊' : next === 'dark' ? '哑光暗色' : '跟随系统'}主题`, 'success');
        return;
      }
      if (cmd.action === 'downloads') {
        requestShowDownloadManager();
        return;
      }
      if (cmd.action === 'settings') {
        if (onOpenSettings) onOpenSettings();
        else window.dispatchEvent(new CustomEvent('libretv:open-settings'));
        return;
      }
      if (cmd.action === 'history') {
        if (onOpenHistory) onOpenHistory();
        else window.dispatchEvent(new CustomEvent('libretv:open-history'));
      }
    },
    [close, onOpenHistory, onOpenSettings, router, setTheme, theme, toast]
  );

  const rows: PaletteRow[] = useMemo(() => {
    const q = query.trim();
    const out: PaletteRow[] = [];

    if (q) {
      out.push({
        id: 'online-search',
        section: 'search',
        icon: 'search',
        title: `在线聚合搜索「${q}」`,
        subtitle: '并发检索所有已启用影视源与私有 NAS 源',
        badge: '回车直搜',
        onSelect: () => goSearch(q),
      });
    }

    // 1. 本地观看历史匹配
    const matchedHistory = (historyList ?? [])
      .map((h) => ({ item: h, m: fuzzyMatch(q, h.title) }))
      .filter((x) => x.m.matched)
      .sort((a, b) => b.m.score - a.m.score || b.item.timestamp - a.item.timestamp)
      .slice(0, q ? 4 : 3);

    for (const { item } of matchedHistory) {
      out.push({
        id: `hist-${item.id}`,
        section: 'local',
        icon: 'clock',
        title: item.title,
        subtitle: `观看历史 · 第 ${String(item.episodeIndex + 1).padStart(2, '0')} 集`,
        badge: '继续观看',
        onSelect: () => {
          close();
          router.push(
            buildWatchUrl({
              sourceKey: item.sourceKey,
              sourceUrl: item.sourceUrl,
              vodId: item.vodId,
              index: item.episodeIndex,
              title: item.title,
            })
          );
        },
      });
    }

    // 2. 直播频道匹配
    const matchedLive = liveRecent
      .map((c) => ({ item: c, m: fuzzyMatch(q, `${c.name} ${c.group ?? ''}`) }))
      .filter((x) => x.m.matched)
      .sort((a, b) => b.m.score - a.m.score)
      .slice(0, 3);

    for (const { item } of matchedLive) {
      out.push({
        id: `live-${item.url}`,
        section: 'local',
        icon: 'bolt',
        title: item.name,
        subtitle: `直播频道${item.group ? ` · ${item.group}` : ''}`,
        badge: '直播',
        onSelect: () => {
          close();
          router.push(`/live?channel=${encodeURIComponent(item.name)}`);
        },
      });
    }

    // 3. 搜索历史匹配
    if (q) {
      const matchedSearch = (searchHist ?? [])
        .filter((s) => fuzzyMatch(q, s.text).matched && s.text.toLowerCase() !== q.toLowerCase())
        .slice(0, 2);
      for (const s of matchedSearch) {
        out.push({
          id: `sh-${s.text}`,
          section: 'local',
          icon: 'search',
          title: s.text,
          subtitle: '最近搜索',
          onSelect: () => goSearch(s.text),
        });
      }
    }

    // 4. 快捷指令匹配
    const commands = buildQuickCommands(user?.role === 'admin');
    const matchedCmds = commands
      .map((cmd) => {
        const best = Math.max(
          fuzzyMatch(q, cmd.label).score,
          ...cmd.keywords.map((k) => fuzzyMatch(q, k).score)
        );
        const matched = !q || fuzzyMatch(q, cmd.label).matched || cmd.keywords.some((k) => fuzzyMatch(q, k).matched);
        return { cmd, score: best, matched };
      })
      .filter((x) => x.matched)
      .sort((a, b) => b.score - a.score)
      .slice(0, q ? 4 : 6);

    for (const { cmd } of matchedCmds) {
      out.push({
        id: cmd.id,
        section: 'command',
        icon: cmd.action === 'theme' ? 'eye' : cmd.action === 'settings' ? 'gear' : cmd.action === 'downloads' ? 'download' : 'arrowLeft',
        title: cmd.label,
        subtitle: cmd.subtitle,
        badge: '指令',
        onSelect: () => executeCommand(cmd),
      });
    }

    return out;
  }, [close, executeCommand, goSearch, historyList, liveRecent, query, router, searchHist, user?.role]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, aiMode]);

  const suggestAi = looksLikeNaturalLanguageQuery(query);

  return (
    // z-[65]：命令板必须压在全局抽屉（z-60）之上，与换源面板同级，低于确认弹窗（z-80）
    <div
      className="fixed inset-0 z-[65] flex items-start justify-center pt-[10vh] sm:pt-[14vh] px-4 bg-black/35 backdrop-blur-sm animate-fade-in"
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="全局命令板"
    >
      <div
        className="w-full max-w-[660px] rounded-2xl bg-surface/95 backdrop-blur-2xl border border-line shadow-[0_24px_80px_rgba(17,19,21,0.18)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶部输入条 */}
        <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-line/80">
          <Icon name={aiMode ? 'cpu' : 'search'} className="w-5 h-5 text-content shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                setAiMode((v) => !v);
                return;
              }
              if (e.key === 'ArrowDown' && !aiMode && rows.length > 0) {
                e.preventDefault();
                setActiveIndex((i) => (i + 1) % rows.length);
                return;
              }
              if (e.key === 'ArrowUp' && !aiMode && rows.length > 0) {
                e.preventDefault();
                setActiveIndex((i) => (i - 1 + rows.length) % rows.length);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (aiMode) {
                  void runAiRecommend();
                } else if (rows[activeIndex]) {
                  rows[activeIndex].onSelect();
                } else if (query.trim()) {
                  goSearch(query);
                }
              }
            }}
            placeholder={
              aiMode
                ? '描述你想看的影片（如：想看一部像海街日记一样治愈的日本海边电影）'
                : '搜索影片、本地历史、直播频道，或描述需求让 AI 选片...'
            }
            className="flex-1 min-w-0 bg-transparent text-[15px] text-content placeholder:text-faint focus:outline-none"
          />

          <button
            type="button"
            onClick={() => {
              if (!aiMode && query.trim()) {
                void runAiRecommend();
              } else {
                setAiMode((v) => !v);
              }
            }}
            className={cn(
              'shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
              aiMode
                ? 'bg-accent text-on-accent'
                : suggestAi
                  ? 'bg-accent text-on-accent animate-pulse'
                  : 'bg-chip text-muted hover:text-content border border-line'
            )}
          >
            <Icon name="cpu" className="w-3.5 h-3.5" />
            {aiMode ? 'AI 选片中' : 'AI 选片'}
          </button>
        </div>

        {/* 主内容区 */}
        <div className="max-h-[62vh] overflow-y-auto scrollbar-thin p-2.5 space-y-2">
          {aiMode ? (
            <div className="p-2 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="font-medium text-content">AI 选片推荐</span>
                  <span className="px-2 py-0.5 rounded-full bg-chip border border-line">
                    {aiConfigured ? 'AI 中转站已就绪' : '需管理员在后台配置 AI 中转站'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void runAiRecommend()}
                  disabled={aiLoading || !query.trim()}
                  className="btn-primary btn-sm"
                >
                  {aiLoading ? '思考中...' : '生成推荐'}
                </button>
              </div>

              {aiError && (
                <div className="rounded-xl bg-danger/10 border border-danger/30 px-3.5 py-2.5 text-xs text-danger">
                  {aiError}
                </div>
              )}

              {aiLoading && aiCards.length === 0 && (
                <div className="py-8 text-center text-sm text-muted">
                  正在通过 AI 中转站为你筛选片单…
                </div>
              )}

              {aiCards.length > 0 && (
                <div className="space-y-2">
                  {aiCards.map((card) => (
                    <div
                      key={card.title}
                      className="flex items-center justify-between gap-3 rounded-xl bg-chip/60 hover:bg-chip px-3.5 py-2.5 border border-line/60 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-content truncate">{card.title}</span>
                          {card.rating && (
                            <span className="text-xs font-semibold text-rating tabular-nums shrink-0">
                              ★ {card.rating}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted mt-0.5 line-clamp-1">{card.reason}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => goSearch(card.title)}
                        className="btn-primary btn-sm shrink-0"
                      >
                        聚合搜索
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {!aiLoading && aiCards.length === 0 && aiRawText && (
                <div className="rounded-xl bg-chip/60 p-3.5 text-xs text-muted whitespace-pre-wrap leading-relaxed">
                  {aiRawText}
                </div>
              )}

              {!aiLoading && !aiRawText && !aiError && (
                <div className="py-5 text-center space-y-2">
                  <p className="text-xs text-muted">试试输入自然语言描述，例如：</p>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {[
                      '想看一部像海街日记一样治愈的日本海边电影',
                      '推荐几部高分硬核科幻烧脑电影',
                      '最近口碑最好的悬疑犯罪剧',
                    ].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => {
                          setQuery(sample);
                          void runAiRecommend(sample);
                        }}
                        className="chip bg-chip hover:bg-hover text-muted hover:text-content border border-line"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {suggestAi && (
                <button
                  type="button"
                  onClick={() => void runAiRecommend()}
                  className="w-full flex items-center justify-between gap-3 rounded-xl bg-accent/5 hover:bg-accent/10 border border-accent/20 px-3.5 py-2.5 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon name="cpu" className="w-4 h-4 text-content shrink-0" />
                    <span className="text-sm font-medium text-content truncate">
                      让 AI 根据「{query.trim()}」为你智能选片
                    </span>
                  </div>
                  <span className="text-xs font-medium text-content shrink-0">点击推荐 →</span>
                </button>
              )}

              {rows.length === 0 ? (
                <div className="py-10 text-center text-sm text-muted">没有匹配的本地记录或指令</div>
              ) : (
                <div className="space-y-0.5">
                  {rows.map((row, idx) => {
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={row.onSelect}
                        className={cn(
                          'w-full flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors',
                          active ? 'bg-chip text-content' : 'text-muted hover:bg-chip/60 hover:text-content'
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon name={row.icon} className="w-4 h-4 shrink-0 opacity-75" />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-content truncate">{row.title}</div>
                            {row.subtitle && (
                              <div className="text-xs text-faint truncate">{row.subtitle}</div>
                            )}
                          </div>
                        </div>
                        {row.badge && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-surface border border-line text-muted shrink-0">
                            {row.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* 底部快捷键提示 */}
        <div className="px-4 py-2.5 border-t border-line/80 bg-chip/40 flex items-center justify-between text-[11px] text-faint">
          <div className="flex items-center gap-3">
            <span>↑↓ 选择</span>
            <span>↵ 确认</span>
            <span>Tab 切换 AI 选片</span>
          </div>
          <span>ESC 关闭</span>
        </div>
      </div>
    </div>
  );
}
