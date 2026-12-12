import type { MutableRefObject } from 'react';
import type Artplayer from 'artplayer';
import { round1 } from './theme-and-config';
import type { PlayerShellRuntimeProps } from './types';

interface BindPlayerInteractionsParams {
  art: Artplayer;
  containerEl: HTMLDivElement | null;
  artRef: MutableRefObject<Artplayer | null>;
  propsRef: MutableRefObject<PlayerShellRuntimeProps>;
  touchPointer: boolean;
  showHint: (text: string) => void;
}

/**
 * 绑定播放器键鼠/触控交互事件并返回完整清理函数：
 * 1. 键盘快捷键（方向键快退/快进、长按 ArrowRight 触发 longPressRate、音量、空格、F/D/C、Shift+I/O/S/E、Alt+←/→ 拦截）；
 * 2. 桌面端（!touchPointer）控制栏 mousemove/mouseleave 自动显隐与初始显示；
 * 3. 移动端长按倍速、contextmenu 抑制与 dblclick（capture）双击播放/暂停。
 */
export function bindPlayerInteractions({
  art,
  containerEl,
  artRef,
  propsRef,
  touchPointer,
  showHint,
}: BindPlayerInteractionsParams): () => void {
  // —— 键盘快捷键（旧版 hotkey:false + 自定义逻辑的移植 + 长按 → 3.0x + D 弹幕 + C 字幕） ——
  let rightHoldTimer: ReturnType<typeof setTimeout> | null = null;
  let rightHoldActive = false;
  let rightHoldPrevRate = 1.0;

  const shortcuts = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // 输入框或按钮获得焦点时不劫持按键：否则空格会吞掉按钮的默认激活
    if (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.closest('button')
    ) {
      return;
    }
    const current = artRef.current;
    if (!current) return;
    if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); return; } // 由父层处理集数切换
    if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); return; }
    switch (e.key) {
      case 'ArrowLeft':
        if (current.currentTime > 5) { current.currentTime -= 5; showHint('快退 5s'); e.preventDefault(); }
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (!e.repeat && !rightHoldTimer && !rightHoldActive) {
          rightHoldPrevRate = current.video?.playbackRate ?? 1.0;
          rightHoldTimer = setTimeout(() => {
            rightHoldTimer = null;
            if (current.video && !current.video.paused) {
              const holdRate = propsRef.current.customSettings?.longPressRate ?? 3;
              rightHoldActive = true;
              current.video.playbackRate = holdRate;
              showHint(`${holdRate}x 倍速中`);
            }
          }, 350);
        }
        break;
      case 'ArrowUp':
        if (current.volume < 1) {
          current.volume = Math.min(1, current.volume + 0.1);
          showHint(`音量 ${Math.round(current.volume * 100)}%`);
          e.preventDefault();
        }
        break;
      case 'ArrowDown':
        if (current.volume > 0) {
          current.volume = Math.max(0, current.volume - 0.1);
          showHint(`音量 ${Math.round(current.volume * 100)}%`);
          e.preventDefault();
        }
        break;
      case ' ':
        current.toggle(); showHint('播放/暂停'); e.preventDefault();
        break;
      case 'f': case 'F':
        current.fullscreen = !current.fullscreen; e.preventDefault();
        break;
      case 'd': case 'D':
        if (e.metaKey || e.ctrlKey || e.altKey) break;
        propsRef.current.onToggleDanmaku?.();
        showHint(propsRef.current.danmakuSettings.enabled ? '弹幕已关闭' : '弹幕已开启');
        e.preventDefault();
        break;
      case 'c': case 'C':
        if (e.metaKey || e.ctrlKey || e.altKey) break;
        propsRef.current.onToggleSubtitle?.();
        showHint(propsRef.current.subtitleSettings.enabled ? '字幕已关闭' : '字幕已开启');
        e.preventDefault();
        break;
      // 标记类快捷键一律要求 Shift：这几键会直接写盘并影响整部剧，
      // 单键太容易误触（误记片头 = 之后每集都被跳过一大段）
      case 'i': case 'I':
        if (!e.shiftKey) break;
        propsRef.current.onRecordSegment?.({
          type: 'opening',
          start: 0,
          end: round1(current.currentTime),
        });
        e.preventDefault();
        break;
      case 'o': case 'O':
        if (!e.shiftKey) break;
        propsRef.current.onRecordSegment?.({
          type: 'ending',
          start: round1(current.currentTime),
          end: -1,
        });
        e.preventDefault();
        break;
      case 's': case 'S':
        if (!e.shiftKey) break;
        propsRef.current.onPendingStart(round1(current.currentTime));
        showHint('片段起点已记录，播放到终点后按 Shift+E');
        e.preventDefault();
        break;
      case 'e': case 'E': {
        if (!e.shiftKey) break;
        const start = propsRef.current.pendingStart;
        if (start === null) {
          showHint('请先按 Shift+S 记录片段起点');
        } else {
          const end = round1(current.currentTime);
          propsRef.current.onPendingStart(null);
          propsRef.current.onRecordSegment?.({ type: 'middle', start, end });
        }
        e.preventDefault();
        break;
      }
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight') return;
    const current = artRef.current;
    if (rightHoldTimer) {
      clearTimeout(rightHoldTimer);
      rightHoldTimer = null;
      if (current && current.duration - current.currentTime > 5) {
        current.currentTime += 5;
        showHint('快进 5s');
      }
    } else if (rightHoldActive) {
      rightHoldActive = false;
      if (current?.video) {
        current.video.playbackRate = rightHoldPrevRate;
        showHint(`${rightHoldPrevRate}x 倍速`);
      }
    }
  };
  document.addEventListener('keydown', shortcuts);
  document.addEventListener('keyup', onKeyUp);

  // —— 移动端长按 3 倍速 ——
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let isLongPress = false;
  let originalRate = 1.0;

  // 全屏时播放器覆盖整个视口，无法依赖 mouseleave 判断“移出播放器”。
  // 改为按鼠标活动计时：停止移动后快速收起控制栏，移动时立即显示。
  let controlHideTimer: ReturnType<typeof setTimeout> | null = null;
  const showControlsOnPointerMove = () => {
    art.controls.show = true;
    if (controlHideTimer) clearTimeout(controlHideTimer);
    controlHideTimer = setTimeout(() => {
      if (!art.setting.show) art.controls.show = false;
    }, 800);
  };
  const hideControlsOnMouseLeave = () => {
    if (controlHideTimer) clearTimeout(controlHideTimer);
    controlHideTimer = null;
    art.controls.show = false;
  };
  // 触屏不监听 mousemove/mouseleave，也跳过初始显示：iOS 点按视频的合成事件
  // 序列是 mousemove → click，若 mousemove 先把 show 置 true，紧跟的 ArtPlayer
  // click toggle 会把它翻回 false——控制栏「闪一下即隐」，正是 issue #937 的病灶
  if (!touchPointer) {
    containerEl?.addEventListener('mousemove', showControlsOnPointerMove);
    containerEl?.addEventListener('mouseleave', hideControlsOnMouseLeave);
    showControlsOnPointerMove();
  }

  const onTouchStart = (e: TouchEvent) => {
    if (art.video?.paused) return;
    // 已有触控在处理时忽略新手指：否则第二指会把 originalRate 捕获成 3.0，
    // 松手后倍速永久卡在 3x；旧定时器句柄也会被覆盖成无法清除的幽灵触发
    if (isLongPress || longPressTimer) return;
    // 控制栏 / 设置面板上的长按不触发倍速（按住进度条拖动、长按倍速菜单项会误触）
    if ((e.target as HTMLElement).closest?.('.art-controls, .art-settings')) return;
    originalRate = art.video.playbackRate;
    longPressTimer = setTimeout(() => {
      if (art.video?.paused) return;
      const holdRate = propsRef.current.customSettings?.longPressRate ?? 3;
      art.video.playbackRate = holdRate;
      isLongPress = true;
      showHint(`${holdRate} 倍速`);
    }, 500);
  };
  const onTouchEnd = () => {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    if (isLongPress) {
      art.video.playbackRate = originalRate;
      isLongPress = false;
      showHint(`${originalRate} 倍速`);
    }
  };
  const onTouchMove = (e: TouchEvent) => {
    if (isLongPress) e.preventDefault();
  };
  // ArtPlayer 的 contextmenu 组件只在桌面端初始化（移动端构造函数里跳过 init），
  // 长按倍速因而会连带呼出系统原生菜单/气泡。播放器表面没有可用的原生菜单，统一抑制
  const onContextMenu = (e: Event) => e.preventDefault();
  const onDblClick = (e: MouseEvent) => {
    if (propsRef.current.customSettings?.doubleClickAction !== 'playpause') return;
    if ((e.target as HTMLElement).closest?.('.art-controls, .art-settings')) return;
    e.preventDefault();
    e.stopPropagation();
    art.toggle();
    showHint(art.video?.paused ? '已暂停' : '继续播放');
  };
  containerEl?.addEventListener('touchstart', onTouchStart, { passive: false });
  containerEl?.addEventListener('touchend', onTouchEnd);
  containerEl?.addEventListener('touchcancel', onTouchEnd);
  containerEl?.addEventListener('touchmove', onTouchMove, { passive: false });
  containerEl?.addEventListener('contextmenu', onContextMenu);
  containerEl?.addEventListener('dblclick', onDblClick, true);

  return () => {
    document.removeEventListener('keydown', shortcuts);
    document.removeEventListener('keyup', onKeyUp);
    if (rightHoldTimer) clearTimeout(rightHoldTimer);
    if (longPressTimer) clearTimeout(longPressTimer);
    containerEl?.removeEventListener('touchstart', onTouchStart);
    containerEl?.removeEventListener('touchend', onTouchEnd);
    containerEl?.removeEventListener('touchcancel', onTouchEnd);
    containerEl?.removeEventListener('touchmove', onTouchMove);
    containerEl?.removeEventListener('contextmenu', onContextMenu);
    containerEl?.removeEventListener('dblclick', onDblClick, true);
    containerEl?.removeEventListener('mousemove', showControlsOnPointerMove);
    containerEl?.removeEventListener('mouseleave', hideControlsOnMouseLeave);
    if (controlHideTimer) clearTimeout(controlHideTimer);
  };
}
