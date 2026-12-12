'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icon';
import { cn } from '@/lib/utils';
import type { SkipMark } from '@libretv/shared/skip-marks';
import { showLiveActivity, updateLiveActivity, dismissLiveActivity } from '@/lib/live-activity';
import type { ChatItem } from './types';

const SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];

interface AiTabProps {
  active: boolean;
  autoSkipSegments: boolean;
  onToggleAutoSkip: (enabled: boolean) => void;
  skipMark?: SkipMark;
  onApplyRecommendedSkip: () => void;
  onOpenSkipPanel: () => void;
  playbackRate: number;
  onPlaybackRateChange: (rate: number) => void;
  videoTitle: string;
  videoYear?: string;
  videoType?: string;
  currentIndex: number;
  totalEpisodes: number;
  antiSpoiler: boolean;
}

export function AiTab({
  active,
  autoSkipSegments,
  onToggleAutoSkip,
  skipMark,
  onApplyRecommendedSkip,
  onOpenSkipPanel,
  playbackRate,
  onPlaybackRateChange,
  videoTitle,
  videoYear,
  videoType,
  currentIndex,
  totalEpisodes,
  antiSpoiler,
}: AiTabProps) {
  // —— AI 伴看助手（跨 Tab 保持挂载以保留对话记录与流式请求） ——
  const [chatHistory, setChatHistory] = useState<ChatItem[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [chatHistory]);

  const askAiAssistant = async (promptText: string) => {
    const question = promptText.trim();
    if (!question || aiStreaming) return;

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    const currentEpNum = currentIndex + 1;
    const nextMessages: ChatItem[] = [...chatHistory, { role: 'user', content: question }];
    setChatHistory([...nextMessages, { role: 'assistant', content: '' }]);
    setChatInput('');
    setAiStreaming(true);
    // 超级岛：AI 思考中（手机顶部胶囊形变提示，不打断页面主画布）
    showLiveActivity({
      id: 'ai-think',
      kind: 'ai',
      title: 'AI 伴看思考中',
      detail: question.slice(0, 60),
      autoHideMs: 0,
    });

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          stream: true,
          scene: 'companion',
          context: {
            title: videoTitle,
            year: videoYear,
            type: videoType,
            episode: currentEpNum,
            totalEpisodes,
            antiSpoiler,
          },
          messages: nextMessages.slice(-6),
        }),
      });

      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'AI 助手暂不可用，请先在后台或设置中配置 AI 中转站');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated += delta;
              setChatHistory((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = { role: 'assistant', content: accumulated };
                return copy;
              });
            }
          } catch {
            // 忽略非标准 SSE 心跳行
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : '请求失败';
      setChatHistory((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: 'assistant', content: `请求异常：${msg}` };
        return copy;
      });
    } finally {
      setAiStreaming(false);
      updateLiveActivity({ detail: '回答已生成', autoHideMs: 2500 });
      setTimeout(() => dismissLiveActivity('ai-think'), 2600);
    }
  };

  if (!active) return null;

  return (
    <div className="space-y-4 max-h-[68vh] overflow-y-auto scrollbar-thin pr-1">
      {/* 智能跳过片头片尾 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-content">智能跳过片头片尾</span>
          <button
            type="button"
            role="switch"
            aria-checked={autoSkipSegments}
            onClick={() => onToggleAutoSkip(!autoSkipSegments)}
            className={cn(
              'w-9 h-5 rounded-full transition-colors relative',
              autoSkipSegments ? 'bg-rating' : 'bg-chip border border-line'
            )}
          >
            <span
              className={cn(
                'block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform absolute top-0.5',
                autoSkipSegments ? 'translate-x-[18px] left-0.5' : 'left-0.5'
              )}
            />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onApplyRecommendedSkip}
            className="flex-1 py-1.5 rounded-full bg-chip hover:bg-hover text-[11px] font-medium text-content transition-colors"
          >
            <Icon name="bolt" className="w-3 h-3 inline" /> 一键应用智能推荐全剧
          </button>
          <button
            type="button"
            onClick={onOpenSkipPanel}
            className="px-2.5 py-1.5 rounded-full border border-line text-[11px] text-muted hover:text-content"
          >
            微调 ({skipMark?.segments.length ?? 0})
          </button>
        </div>
      </div>

      {/* 精细倍速 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-content">播放倍速</span>
          <span className="text-faint">长按 → 临时 3.0x</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {SPEED_OPTIONS.map((rate) => {
            const activeRate = Math.abs(playbackRate - rate) < 0.01;
            return (
              <button
                key={rate}
                type="button"
                onClick={() => onPlaybackRateChange(rate)}
                className={cn(
                  'px-2 py-1 rounded-full text-[11px] tabular-nums transition-colors',
                  activeRate ? 'bg-accent text-on-accent font-medium' : 'bg-chip text-muted hover:text-content'
                )}
              >
                {rate}x
              </button>
            );
          })}
        </div>
      </div>

      <hr className="border-line/70" />

      {/* AI 伴看助手（防剧透锁定） */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-content">AI 伴看助手</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-chip text-muted">
            <Icon name="lock" className="w-3 h-3 inline" /> 防剧透锁定至第 {currentIndex + 1} 集
          </span>
        </div>

        <div className="flex flex-wrap gap-1">
          {[
            { label: '无剧透背景', prompt: `请用简练的语言介绍《${videoTitle}》的创作背景与时代设定，不要剧透第 ${currentIndex + 1} 集之后的内容。` },
            { label: '镜头与剧情解析', prompt: `请结合第 ${currentIndex + 1} 集之前的剧情，解析目前的核心悬念、人物关系与视听语言亮点。` },
            { label: '相似推荐', prompt: `如果喜欢《${videoTitle}》目前的风格，请推荐 3 部气质相近的高分影视作品并说明理由。` },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={aiStreaming}
              onClick={() => void askAiAssistant(preset.prompt)}
              className="px-2.5 py-1 rounded-full bg-chip hover:bg-hover text-[11px] text-content transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {chatHistory.length > 0 && (
          <div className="rounded-xl bg-chip/60 border border-line/60 p-2.5 space-y-2 max-h-52 overflow-y-auto scrollbar-thin text-xs">
            {chatHistory.map((msg, idx) => (
              <div
                key={idx}
                className={cn(
                  'leading-relaxed whitespace-pre-wrap',
                  msg.role === 'user' ? 'text-content font-medium' : 'text-muted'
                )}
              >
                <span className="text-[10px] text-faint mr-1">
                  {msg.role === 'user' ? '你:' : 'AI:'}
                </span>
                {msg.content || (aiStreaming ? '思考中...' : '')}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askAiAssistant(chatInput);
          }}
          className="flex gap-1.5"
        >
          <input
            className="input flex-1 text-xs h-8 px-2.5"
            placeholder={`问第 ${currentIndex + 1} 集相关问题（不剧透）...`}
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
          />
          <button
            type="submit"
            disabled={aiStreaming || !chatInput.trim()}
            className="btn-primary btn-sm rounded-full px-3"
          >
            {aiStreaming ? '...' : '发送'}
          </button>
        </form>
      </div>
    </div>
  );
}
