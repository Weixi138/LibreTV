'use client';

import type { PartyMessage } from '@libretv/shared/party-dto';
import { cn } from '@/lib/utils';
import { Icon } from './icon';

/**
 * 轻量一起看面板（v5 轻弹层）。
 * - 未入房：一键创建房间（房主）或提示通过邀请链接加入；
 * - 已入房：显示房间号、在线成员、邀请链接，可展开极简聊天侧栏；
 * - 单人观影不渲染本组件（由 WatchPage 按 partyPanelOpen 控制），零额外开销。
 */

export interface WatchPartyPanelProps {
  roomId: string;
  hostKey: string;
  connected: boolean;
  error?: string;
  members: Array<{ id: string; name: string }>;
  messages: PartyMessage[];
  chatOpen: boolean;
  onToggleChat: () => void;
  chatText: string;
  onChatTextChange: (text: string) => void;
  onSendChat: () => void | Promise<void>;
  creating: boolean;
  onCreate: () => void | Promise<void>;
  onCopyInvite: () => void | Promise<void>;
  onLeave: () => void;
  onClose: () => void;
}

export function WatchPartyPanel({
  roomId,
  hostKey,
  connected,
  error,
  members,
  messages,
  chatOpen,
  onToggleChat,
  chatText,
  onChatTextChange,
  onSendChat,
  creating,
  onCreate,
  onCopyInvite,
  onLeave,
  onClose,
}: WatchPartyPanelProps) {
  return (
    <>
      <div className="fixed inset-0 z-[80] bg-black/20 backdrop-blur-[2px]" aria-hidden onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="一起看"
        className="fixed z-[81] right-3 sm:right-6 top-[calc(env(safe-area-inset-top,0px)+3.75rem)] w-[min(94vw,22rem)] rounded-2xl bg-surface border border-line shadow-[0_18px_50px_rgba(17,19,21,0.16)] p-4 animate-fade-in"
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="font-display text-base font-bold text-content">一起看</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭一起看面板"
            className="p-1 rounded-full text-muted hover:text-content hover:bg-hover transition-colors"
          >
            ✕
          </button>
        </div>

        {!roomId ? (
          <>
            <p className="text-xs text-muted leading-relaxed mb-3">
              创建房间后，房主的播放/暂停/跳转会实时同步给好友；聊天只保留最近 50 条。
            </p>
            <button
              type="button"
              className="btn-primary btn-sm w-full"
              disabled={creating}
              onClick={() => void onCreate()}
            >
              {creating ? '创建中…' : '创建一起看房间'}
            </button>
            <p className="text-[11px] text-faint mt-2 leading-relaxed">
              也可以直接打开好友发来的邀请链接（含 room 参数）加入。
            </p>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 mb-2.5 flex-wrap">
              <span className="chip bg-chip text-content font-medium">房间 {roomId}</span>
              <span
                className={cn(
                  'chip',
                  connected ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning'
                )}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                {connected ? '已连接' : '连接中'}
              </span>
              {hostKey && <span className="chip bg-accent text-on-accent">房主</span>}
              <span className="chip bg-chip text-muted">{members.length} 人在线</span>
            </div>

            {error && <p className="text-[11px] text-danger mb-2">{error}</p>}

            <div className="flex items-center gap-1.5 mb-2">
              <button type="button" className="btn-ghost btn-sm flex-1" onClick={() => void onCopyInvite()}>
                复制邀请链接
              </button>
              <button
                type="button"
                className={cn('btn-sm', chatOpen ? 'btn-primary' : 'btn-ghost')}
                onClick={onToggleChat}
                aria-expanded={chatOpen}
              >
                聊天
              </button>
            </div>

            {/* 极简聊天：折叠时不占主画布 */}
            {chatOpen && (
              <div className="rounded-xl border border-line bg-card overflow-hidden animate-fade-in">
                <div className="max-h-48 overflow-y-auto scrollbar-thin p-2 space-y-1.5">
                  {messages.length === 0 ? (
                    <p className="text-[11px] text-faint text-center py-3">还没有消息，打个招呼吧</p>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id} className="text-[11px] leading-relaxed">
                        <span className="text-faint">{m.name}</span>
                        <span className="text-content ml-1 break-words">{m.text}</span>
                      </div>
                    ))
                  )}
                </div>
                <form
                  className="flex items-center gap-1.5 border-t border-line p-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void onSendChat();
                  }}
                >
                  <input
                    value={chatText}
                    onChange={(e) => onChatTextChange(e.target.value.slice(0, 200))}
                    placeholder="发条消息…"
                    aria-label="一起看聊天输入"
                    className="min-w-0 flex-1 rounded-lg bg-chip border border-line px-2 py-1 text-[11px] text-content placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-accent/40"
                  />
                  <button type="submit" className="btn-primary btn-sm shrink-0" disabled={!chatText.trim()}>
                    <Icon name="message" className="w-3.5 h-3.5" />
                    <span className="sr-only">发送</span>
                  </button>
                </form>
              </div>
            )}

            <button
              type="button"
              onClick={onLeave}
              className="mt-3 w-full rounded-full text-[11px] text-faint hover:text-danger py-1 transition-colors"
            >
              退出房间
            </button>
          </>
        )}
      </div>
    </>
  );
}
