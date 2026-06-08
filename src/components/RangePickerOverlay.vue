<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { saveCaptureRegion } from '../utils/captureRegion';

const dragging = ref(false);
const start = ref<{ x: number; y: number } | null>(null);
const end = ref<{ x: number; y: number } | null>(null);
const screenshotBase64 = ref('');

let pendingFrame: number | null = null;
let pendingX = 0;
let pendingY = 0;
let unlistenBackgroundUpdated: (() => void) | null = null;

/** 既写到 DevTools console，也写到 Rust 那边的 %TEMP%\bidkingcalc-debug.log。 */
function flog(msg: string, data?: Record<string, unknown>) {
  const line = data ? `${msg} ${JSON.stringify(data)}` : msg;
  console.info('[range-picker]', line);
  void invoke('append_debug_log', { line: `[range-picker] ${line}` }).catch(() => {});
}

const rect = computed(() => {
  if (!start.value || !end.value) {
    return null;
  }
  const x = Math.min(start.value.x, end.value.x);
  const y = Math.min(start.value.y, end.value.y);
  const width = Math.abs(start.value.x - end.value.x);
  const height = Math.abs(start.value.y - end.value.y);
  return { x, y, width, height };
});

const rootStyle = computed(() => {
  if (!screenshotBase64.value) {
    return {};
  }
  return {
    backgroundImage: `linear-gradient(rgba(0, 0, 0, 0.45), rgba(0, 0, 0, 0.45)), url(data:image/png;base64,${screenshotBase64.value})`,
    backgroundSize: '100% 100%',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
  };
});

function onDown(e: MouseEvent) {
  if (e.button !== 0) {
    return;
  }
  dragging.value = true;
  start.value = { x: e.clientX, y: e.clientY };
  end.value = { x: e.clientX, y: e.clientY };
  flog('drag start', { x: e.clientX, y: e.clientY });
}

/**
 * 用 requestAnimationFrame 节流：原版每个 mousemove 都会改 end.value 触发响应式重渲染，
 * 在 4K + 全屏背景图的覆盖窗口下会让 WebView 严重卡顿，体感像是"点了就死机"。
 * 改成 16ms 一次更新，UI 还是跟手，但负载下降一个数量级。
 */
function onMove(e: MouseEvent) {
  if (!dragging.value || !start.value) {
    return;
  }
  pendingX = e.clientX;
  pendingY = e.clientY;
  if (pendingFrame !== null) {
    return;
  }
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    end.value = { x: pendingX, y: pendingY };
  });
}

function onUp() {
  if (dragging.value && rect.value) {
    flog('drag end', rect.value);
  }
  dragging.value = false;
}

async function closePicker(action: 'confirm' | 'cancel') {
  try {
    await invoke('close_capture_region_picker');
    flog('close success', { action });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    flog('close failed', { action, reason });
  }
}

async function loadBackground() {
  try {
    const base64 = await invoke<string>('read_range_picker_background_base64');
    screenshotBase64.value = base64;
    flog('background screenshot ready', { base64Length: base64.length });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    flog('background screenshot failed', { reason });
  }
}

async function confirm() {
  if (!rect.value) {
    return;
  }
  if (rect.value.width < 12 || rect.value.height < 12) {
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const normalized = {
    x: rect.value.x / w,
    y: rect.value.y / h,
    width: rect.value.width / w,
    height: rect.value.height / h,
  };
  flog('confirm', {
    rect: rect.value,
    viewport: { w, h },
    normalized,
    devicePixelRatio: window.devicePixelRatio,
  });
  await saveCaptureRegion({
    x: normalized.x,
    y: normalized.y,
    width: normalized.width,
    height: normalized.height,
  });
  await emit('capture-region-saved', { saved: true });
  await closePicker('confirm');
}

async function cancel() {
  flog('cancel');
  await emit('capture-region-cancelled');
  await closePicker('cancel');
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    flog('esc cancel');
    void cancel();
  }
}

onMounted(() => {
  flog('mounted', {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
    userAgent: navigator.userAgent.slice(0, 120),
  });
  void loadBackground();
  void listen('range-picker-background-updated', () => {
    start.value = null;
    end.value = null;
    dragging.value = false;
    void loadBackground();
  }).then((unlisten) => {
    unlistenBackgroundUpdated = unlisten;
  });
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
});

onUnmounted(() => {
  if (pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
  }
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('mousemove', onMove, true);
  window.removeEventListener('mouseup', onUp, true);
  if (unlistenBackgroundUpdated) {
    unlistenBackgroundUpdated();
    unlistenBackgroundUpdated = null;
  }
});
</script>

<template>
  <div class="picker-root" :style="rootStyle" @mousedown="onDown" @contextmenu.prevent="cancel">
    <div class="picker-top" @mousedown.stop>
      <span>拖拽选择截图范围，确认后后续截图都按该范围</span>
      <div class="picker-actions">
        <button type="button" class="picker-btn" @click.stop="cancel">取消</button>
        <button type="button" class="picker-btn picker-btn--primary" :disabled="!rect" @click.stop="confirm">
          确认范围
        </button>
      </div>
    </div>

    <div v-if="rect" class="picker-rect" :style="{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` }" />
  </div>
</template>

