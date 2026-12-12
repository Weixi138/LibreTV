'use client';

import type { Dispatch, SetStateAction } from 'react';
import { Icon } from '@/components/icon';
import { useToast } from '@/components/toast';
import { addBookmark, removeBookmark } from '@/lib/db';
import { scheduleSync } from '@/lib/sync-client';
import { formatTime } from '@/lib/utils';

export interface BookmarkDraft {
  timeSeconds: number;
  screenshotDataUrl?: string;
  note: string;
  subtitleText: string;
}

interface WatchBookmarkModalProps {
  open: boolean;
  draft: BookmarkDraft | null;
  setDraft: Dispatch<SetStateAction<BookmarkDraft | null>>;
  onClose: () => void;
  profileId: string;
  sourceKey: string;
  sourceUrl?: string;
  vodId: string;
  currentUrl: string;
  videoTitle: string;
  currentIndex: number;
}

export function WatchBookmarkModal({
  open,
  draft,
  setDraft,
  onClose,
  profileId,
  sourceKey,
  sourceUrl,
  vodId,
  currentUrl,
  videoTitle,
  currentIndex,
}: WatchBookmarkModalProps) {
  const { toast } = useToast();

  if (!open || !draft) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const saved = await addBookmark({
            profileId,
            sourceKey,
            sourceUrl,
            vodId: vodId || currentUrl,
            title: videoTitle,
            episodeIndex: currentIndex,
            timeSeconds: draft.timeSeconds,
            screenshotDataUrl: draft.screenshotDataUrl,
            subtitleText: draft.subtitleText.trim() || undefined,
            note: draft.note.trim() || undefined,
          });
          scheduleSync(profileId);
          onClose();
          toast(`已保存高光影记（${formatTime(saved.timeSeconds)}）`, 'success', {
            duration: 5000,
            action: {
              label: '撤销',
              onClick: () => {
                void removeBookmark(saved.id).then(() => scheduleSync(profileId));
              },
            },
          });
        }}
        className="w-full max-w-md bg-surface rounded-2xl border border-line shadow-2xl p-5 space-y-3.5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-content">
            保存高光影记 · {formatTime(draft.timeSeconds)}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full text-muted hover:text-content"
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
        {draft.screenshotDataUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={draft.screenshotDataUrl}
            alt="当前帧截图"
            className="w-full aspect-video object-cover rounded-xl bg-black"
          />
        )}
        <input
          className="input w-full text-xs"
          placeholder="可选：摘录一句台词或字幕..."
          value={draft.subtitleText}
          onChange={(e) =>
            setDraft((prev) => (prev ? { ...prev, subtitleText: e.target.value } : prev))
          }
        />
        <textarea
          rows={2}
          className="input w-full text-sm resize-none"
          placeholder="记录此刻随感..."
          value={draft.note}
          onChange={(e) =>
            setDraft((prev) => (prev ? { ...prev, note: e.target.value } : prev))
          }
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="btn-ghost btn-sm rounded-full"
            onClick={onClose}
          >
            取消
          </button>
          <button type="submit" className="btn-primary btn-sm rounded-full">
            保存影记
          </button>
        </div>
      </form>
    </div>
  );
}
