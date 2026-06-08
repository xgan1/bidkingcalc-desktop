<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { CaptureRegion } from '../utils/captureRegion';

defineProps<{ base64: string }>();
const emit = defineEmits<{
  confirm: [region: CaptureRegion];
  cancel: [];
}>();

const imgRef = ref<HTMLImageElement | null>(null);
const dragging = ref(false);
/** 起止点为相对于 <img> 元素左上角的像素坐标。 */
const start = ref<{ x: number; y: number } | null>(null);
const end = ref<{ x: number; y: number } | null>(null);

let pendingFrame: number | null = null;
let pendingX = 0;
let pendingY = 0;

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

/**
 * 拖拽矩形按 fixed 定位绘制——viewport 绝对坐标 = 图片 BoundingClientRect 左上角 + 图内偏移。
 * 这样就算 stage 滚动 / 主窗口 resize，矩形位置也会随每次响应式更新自动跟上。
 */
const rectFixedStyle = computed(() => {
  if (!rect.value || !imgRef.value) {
    return null;
  }
  const r = imgRef.value.getBoundingClientRect();
  return {
    left: `${r.left + rect.value.x}px`,
    top: `${r.top + rect.value.y}px`,
    width: `${rect.value.width}px`,
    height: `${rect.value.height}px`,
  };
});

function localCoords(e: MouseEvent): { x: number; y: number } | null {
  if (!imgRef.value) {
    return null;
  }
  const r = imgRef.value.getBoundingClientRect();
  const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
  const y = Math.max(0, Math.min(r.height, e.clientY - r.top));
  return { x, y };
}

function onImgMouseDown(e: MouseEvent) {
  if (e.button !== 0) {
    return;
  }
  e.preventDefault();
  const p = localCoords(e);
  if (!p) {
    return;
  }
  start.value = p;
  end.value = p;
  dragging.value = true;
}

function onMouseMove(e: MouseEvent) {
  if (!dragging.value) {
    return;
  }
  const p = localCoords(e);
  if (!p) {
    return;
  }
  pendingX = p.x;
  pendingY = p.y;
  if (pendingFrame !== null) {
    return;
  }
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = null;
    end.value = { x: pendingX, y: pendingY };
  });
}

function onMouseUp() {
  dragging.value = false;
}

function onConfirm() {
  if (!rect.value || !imgRef.value) {
    return;
  }
  if (rect.value.width < 8 || rect.value.height < 8) {
    return;
  }
  const r = imgRef.value.getBoundingClientRect();
  const region: CaptureRegion = {
    x: clamp01(rect.value.x / r.width),
    y: clamp01(rect.value.y / r.height),
    width: clamp01(rect.value.width / r.width),
    height: clamp01(rect.value.height / r.height),
  };
  emit('confirm', region);
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function onCancel() {
  emit('cancel');
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    onCancel();
  }
}

onMounted(() => {
  window.addEventListener('mousemove', onMouseMove, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('keydown', onKeydown, true);
});

onUnmounted(() => {
  if (pendingFrame !== null) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
  }
  window.removeEventListener('mousemove', onMouseMove, true);
  window.removeEventListener('mouseup', onMouseUp, true);
  window.removeEventListener('keydown', onKeydown, true);
});
</script>

<template>
  <div class="inline-picker-mask">
    <div class="inline-picker-toolbar">
      <span class="inline-picker-tip">在下方截图上拖拽选择范围；按 Esc 或"取消"退出</span>
      <span v-if="rect" class="inline-picker-info">
        矩形：{{ Math.round(rect.width) }} × {{ Math.round(rect.height) }} px（缩略图坐标）
      </span>
      <button type="button" class="inline-picker-btn" @click="onCancel">取消</button>
      <button
        type="button"
        class="inline-picker-btn inline-picker-btn--primary"
        :disabled="!rect || rect.width < 8 || rect.height < 8"
        @click="onConfirm"
      >
        确认范围
      </button>
    </div>
    <div class="inline-picker-stage">
      <img
        ref="imgRef"
        class="inline-picker-img"
        :src="`data:image/png;base64,${base64}`"
        draggable="false"
        @mousedown="onImgMouseDown"
        alt="待选范围的全屏截图"
      />
    </div>
    <div v-if="rectFixedStyle" class="inline-picker-rect" :style="rectFixedStyle" />
  </div>
</template>

<style scoped>
.inline-picker-mask {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(8, 8, 14, 0.92);
  display: flex;
  flex-direction: column;
  user-select: none;
}

.inline-picker-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: #181820;
  color: #fff;
  border-bottom: 1px solid #2c2c36;
  font-size: 13px;
  flex-shrink: 0;
}

.inline-picker-tip {
  flex: 1;
  min-width: 0;
}

.inline-picker-info {
  color: #c4b5fd;
  font-variant-numeric: tabular-nums;
}

.inline-picker-btn {
  padding: 7px 14px;
  border-radius: 8px;
  border: 1px solid #4b5563;
  background: #1f2937;
  color: #fff;
  cursor: pointer;
  font-size: 13px;
}

.inline-picker-btn--primary {
  background: #863bff;
  border-color: #863bff;
}

.inline-picker-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.inline-picker-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #050509;
  padding: 12px;
}

.inline-picker-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  cursor: crosshair;
  display: block;
  user-select: none;
  -webkit-user-drag: none;
}

.inline-picker-rect {
  position: fixed;
  border: 2px solid #863bff;
  background: rgba(134, 59, 255, 0.18);
  box-shadow: 0 0 12px rgba(134, 59, 255, 0.55);
  pointer-events: none;
}
</style>
