'use client';

import { useState } from 'react';
import type { AdminLiveSource, AdminSubscription, AdminVodSource, PublicPrivateMediaSource } from '@/lib/admin-dto';
import { useToast } from '@/components/toast';
import { adminJson } from './admin-types';
import type { SaveAll } from './sources/types';
import { LocalSyncBanner } from './sources/local-sync-banner';
import { SubscriptionsSection } from './sources/subscriptions-section';
import { VodSourcesSection } from './sources/vod-sources-section';
import { LiveSourcesSection } from './sources/live-sources-section';
import { PrivateSourcesSection } from './sources/private-sources-section';

export function SourcesPanel({
  sources,
  liveSources,
  privateSources = [],
  subscriptions = [],
  focusSignal = 0,
  onChange,
  onProbeAll,
  probing,
}: {
  sources: AdminVodSource[];
  liveSources: AdminLiveSource[];
  privateSources?: PublicPrivateMediaSource[];
  subscriptions?: AdminSubscription[];
  focusSignal?: number;
  onChange: (
    nextVod: AdminVodSource[],
    nextLive: AdminLiveSource[],
    nextPrivate?: PublicPrivateMediaSource[],
    nextSubscriptions?: AdminSubscription[]
  ) => void;
  onProbeAll: () => void;
  probing: boolean;
}) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [classifying, setClassifying] = useState(false);

  const saveAll: SaveAll = async (
    nextVod,
    nextLive,
    nextPrivatePayload,
    nextSubscriptions,
    successMsg = '已保存并全局下发'
  ) => {
    setSaving(true);
    try {
      const res = await adminJson<{
        sources: AdminVodSource[];
        liveSources: AdminLiveSource[];
        privateSources?: PublicPrivateMediaSource[];
        subscriptions?: AdminSubscription[];
      }>('/api/admin/sources', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sources: nextVod,
          liveSources: nextLive,
          ...(nextPrivatePayload !== undefined ? { privateSources: nextPrivatePayload } : {}),
          ...(nextSubscriptions !== undefined ? { subscriptions: nextSubscriptions } : {}),
        }),
      });
      onChange(res.sources, res.liveSources, res.privateSources, res.subscriptions);
      toast(successMsg, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <LocalSyncBanner
        sources={sources}
        liveSources={liveSources}
        subscriptions={subscriptions}
        saving={saving}
        saveAll={saveAll}
      />

      <SubscriptionsSection
        sources={sources}
        liveSources={liveSources}
        subscriptions={subscriptions}
        focusSignal={focusSignal}
        saving={saving}
        onChange={onChange}
        saveAll={saveAll}
      />

      <VodSourcesSection
        sources={sources}
        liveSources={liveSources}
        saving={saving}
        classifying={classifying}
        setClassifying={setClassifying}
        onProbeAll={onProbeAll}
        probing={probing}
        onChange={onChange}
        saveAll={saveAll}
      />

      <LiveSourcesSection
        sources={sources}
        liveSources={liveSources}
        saving={saving}
        saveAll={saveAll}
      />

      <PrivateSourcesSection
        sources={sources}
        liveSources={liveSources}
        privateSources={privateSources}
        saving={saving}
        saveAll={saveAll}
      />
    </div>
  );
}
