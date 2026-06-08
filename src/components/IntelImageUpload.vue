<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { convertFileSrc } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { emit, listen } from '@tauri-apps/api/event';
import {
  INTEL_FIELD_LABELS,
  INTEL_FIELD_ORDER,
} from '../utils/intelFieldLabels';
import { clearIntelAccumState, loadIntelAccum } from '../utils/intelFormBridge';
import type { IntelPublishPayload } from '../utils/intelFormBridge';
import { runIntelFromImageBlob } from '../utils/intelPipeline';
import { base64ToBlob } from '../utils/ocr';
import { normalizeOcrText, type IntelFormPatch } from '../utils/parse-game-intel';

const MAX_IMAGES = 4;
const LAST_PICKER_DIR_KEY = 'bidkingcalc-last-picker-dir';

type SlotStatus = 'processing' | 'done' | 'error';

type UploadSlot = {
  id: string;
  name: string;
  thumbUrl: string;
  status: SlotStatus;
  fieldsFound: number;
  error?: string;
  patch: IntelFormPatch;
  ocrText?: string;
};

type CaptureDebug = {
  imagePath: string;
  previewUrl: string;
  previewBlobUrl?: string;
  ocrText: string;
  createdAt: string;
};
type CaptureDebugReady = {
  imagePath: string;
  ocrText: string;
  createdAt: string;
};
type AssistantError = {
  step: string;
  reason: string;
};

const props = defineProps<{
  disabled?: boolean;
}>();

const slots = ref<UploadSlot[]>([]);
const dragOver = ref(false);
const dragDepth = ref(0);
const busy = ref(false);
const accum = ref<IntelFormPatch>(loadIntelAccum());
const fileInputRef = ref<HTMLInputElement | null>(null);
const pasteZoneRef = ref<HTMLElement | null>(null);
const pasteHint = ref('');
const isDev = import.meta.env.DEV;
const captureDebug = ref<CaptureDebug | null>(null);
const assistantError = ref('');
const showCaptureDebugDetails = ref(false);
const captureDownloadStatus = ref('');

function revokeCapturePreviewUrl() {
  if (captureDebug.value?.previewBlobUrl) {
    URL.revokeObjectURL(captureDebug.value.previewBlobUrl);
  }
}

const canAddMore = computed(() => slots.value.length < MAX_IMAGES);

const filledExtractRows = computed(() =>
  INTEL_FIELD_ORDER.filter((key) => {
    const v = accum.value[key];
    return v !== undefined && String(v).trim() !== '';
  }).map((key) => ({
    key,
    label: INTEL_FIELD_LABELS[key],
    value: accum.value[key] as string,
  })),
);

function nextId(): string {
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) {
    return true;
  }
  return /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
}

function extractImageFilesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) {
    return [];
  }
  const files: File[] = [];
  if (dt.files?.length) {
    for (const f of dt.files) {
      if (isImageFile(f)) {
        files.push(f);
      }
    }
  }
  if (files.length === 0 && dt.items) {
    for (const item of dt.items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && isImageFile(f)) {
          files.push(f);
        }
      }
    }
  }
  return files;
}

function extractImageFilesFromClipboard(data: DataTransfer | null): File[] {
  const files = extractImageFilesFromDataTransfer(data);
  if (files.length > 0 || !data?.items) {
    return files;
  }
  for (const item of data.items) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) {
        files.push(f);
      }
    }
  }
  return files;
}

function isFormTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.closest('[data-intel-paste-zone]')) {
    return false;
  }
  return !!target.closest('input, textarea, select, [contenteditable="true"]');
}

async function ingestFiles(files: FileList | File[]) {
  if (props.disabled || busy.value) {
    return;
  }
  const list = [...files].filter(isImageFile);
  const room = MAX_IMAGES - slots.value.length;
  if (room <= 0 || list.length === 0) {
    if (list.length === 0 && files.length > 0) {
      pasteHint.value = '未识别到图片文件，请拖入 png/jpg 等格式。';
    }
    return;
  }

  pasteHint.value = '';
  busy.value = true;
  try {
    for (const file of list.slice(0, room)) {
      const id = nextId();
      const thumbUrl = URL.createObjectURL(file);
      slots.value.push({
        id,
        name: file.name || '粘贴的图片',
        thumbUrl,
        status: 'processing',
        fieldsFound: 0,
        patch: {},
      });

      const slot = slots.value.find((s) => s.id === id);
      if (!slot) {
        continue;
      }

      try {
        const result = await runIntelFromImageBlob(file, 'merge');
        slot.status = 'done';
        slot.patch = result.patch;
        slot.ocrText = result.ocrText;
        slot.fieldsFound = Object.values(result.patch).filter(
          (v) => v !== undefined && String(v).trim() !== '',
        ).length;
        accum.value = result.merged;
      } catch (e) {
        slot.status = 'error';
        slot.error = e instanceof Error ? e.message : String(e);
      }
    }
  } finally {
    busy.value = false;
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault();
  e.stopPropagation();
  dragDepth.value = 0;
  dragOver.value = false;
  const files = extractImageFilesFromDataTransfer(e.dataTransfer);
  if (files.length > 0) {
    void ingestFiles(files);
  }
}

function onDragEnter(e: DragEvent) {
  e.preventDefault();
  e.stopPropagation();
  dragDepth.value += 1;
  dragOver.value = true;
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
}

function onDragOver(e: DragEvent) {
  e.preventDefault();
  e.stopPropagation();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
}

function onDragLeave(e: DragEvent) {
  e.preventDefault();
  e.stopPropagation();
  dragDepth.value = Math.max(0, dragDepth.value - 1);
  if (dragDepth.value === 0) {
    dragOver.value = false;
  }
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) {
    void ingestFiles(input.files);
    input.value = '';
  }
}

function openFilePicker() {
  void openFilePickerNativeFirst();
}

function toFileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || 'picked-image.png';
}

function toDirFromPath(path: string): string | null {
  const parts = path.split(/[\\/]/);
  if (parts.length <= 1) {
    return null;
  }
  return parts.slice(0, -1).join('\\');
}

async function pathToFile(path: string): Promise<File> {
  const base64 = await invoke<string>('read_image_file_base64', { path });
  const ext = path.toLowerCase();
  const mime = ext.endsWith('.jpg') || ext.endsWith('.jpeg')
    ? 'image/jpeg'
    : ext.endsWith('.webp')
      ? 'image/webp'
      : ext.endsWith('.bmp')
        ? 'image/bmp'
        : ext.endsWith('.gif')
          ? 'image/gif'
          : 'image/png';
  const blob = base64ToBlob(base64, mime);
  return new File([blob], toFileNameFromPath(path), { type: mime });
}

async function openFilePickerNativeFirst() {
  if (props.disabled || busy.value || !canAddMore.value) {
    return;
  }
  try {
    const defaultPath = localStorage.getItem(LAST_PICKER_DIR_KEY) || undefined;
    const picked = await open({
      multiple: true,
      defaultPath,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }],
    });
    if (!picked) {
      return;
    }
    const paths = Array.isArray(picked) ? picked : [picked];
    if (paths.length === 0) {
      return;
    }
    const firstDir = toDirFromPath(paths[0]);
    if (firstDir) {
      localStorage.setItem(LAST_PICKER_DIR_KEY, firstDir);
    }
    const files: File[] = [];
    for (const p of paths) {
      files.push(await pathToFile(p));
    }
    await ingestFiles(files);
  } catch {
    // 非 Tauri 或权限异常时回退到 input file。
    fileInputRef.value?.click();
  }
}

function focusPasteZone() {
  pasteZoneRef.value?.focus();
  pasteHint.value = '已选中粘贴区，请按 Ctrl+V';
}

function onPaste(e: ClipboardEvent) {
  if (props.disabled || !canAddMore.value) {
    return;
  }
  const inPasteZone = pasteZoneRef.value?.contains(e.target as Node);
  if (isFormTextTarget(e.target) && !inPasteZone) {
    return;
  }

  const files = extractImageFilesFromClipboard(e.clipboardData);
  if (files.length > 0) {
    e.preventDefault();
    void ingestFiles(files);
  }
}

async function pasteFromClipboardApi() {
  if (props.disabled || !canAddMore.value || busy.value) {
    return;
  }
  pasteHint.value = '';
  try {
    if (!navigator.clipboard?.read) {
      focusPasteZone();
      pasteHint.value = '请点「粘贴区」后按 Ctrl+V';
      return;
    }
    const items = await navigator.clipboard.read();
    const files: File[] = [];
    for (const item of items) {
      for (const type of item.types) {
        if (type.startsWith('image/')) {
          const blob = await item.getType(type);
          files.push(new File([blob], 'clipboard.png', { type }));
        }
      }
    }
    if (files.length > 0) {
      await ingestFiles(files);
      return;
    }
    focusPasteZone();
    pasteHint.value = '剪贴板里没有图片，请先 Win+Shift+S 截图后再试';
  } catch {
    focusPasteZone();
    pasteHint.value = '无法直接读剪贴板：请先点一下「粘贴区」，再按 Ctrl+V';
  }
}

function removeSlot(id: string) {
  const slot = slots.value.find((s) => s.id === id);
  if (slot) {
    URL.revokeObjectURL(slot.thumbUrl);
  }
  slots.value = slots.value.filter((s) => s.id !== id);
}

function clearAll() {
  for (const s of slots.value) {
    URL.revokeObjectURL(s.thumbUrl);
  }
  slots.value = [];
}

async function resetRecognitionState() {
  clearAll();
  revokeCapturePreviewUrl();
  accum.value = {};
  pasteHint.value = '';
  assistantError.value = '';
  captureDownloadStatus.value = '';
  showCaptureDebugDetails.value = false;
  captureDebug.value = null;
  await clearIntelAccumState();
  await emit('assistant-reset');
}

async function downloadCaptureDebug() {
  if (!captureDebug.value) {
    return;
  }
  const { imagePath, createdAt, previewUrl } = captureDebug.value;
  console.info('[capture-download] start', { imagePath, previewUrl, createdAt });
  captureDownloadStatus.value = '正在保存到桌面…';
  try {
    const savedPath = await invoke<string>('save_capture_debug_to_desktop', { path: imagePath });
    captureDownloadStatus.value = `已保存到桌面：${toFileNameFromPath(savedPath)}`;
    console.info('[capture-download] desktop save success', { savedPath, imagePath });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error('[capture-download] failed', { imagePath, reason });
    assistantError.value = `下载截图失败：${reason}`;
    captureDownloadStatus.value = '保存到桌面失败，已尝试浏览器下载';
    try {
      const base64 = await invoke<string>('read_image_file_base64', { path: imagePath });
      const blob = base64ToBlob(base64, 'image/png');
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl || previewUrl;
      a.download = `capture-${createdAt}.png`;
      a.click();
      URL.revokeObjectURL(objectUrl);
    } catch {
      // Keep the visible error above.
    }
  }
}

onMounted(() => {
  window.addEventListener('paste', onPaste, true);
  captureDebug.value = null;
  void listen<IntelPublishPayload>('intel-parsed', (e) => {
    accum.value = { ...e.payload.patch };
  });
  void listen<CaptureDebugReady>('assistant-capture-debug-ready', (e) => {
    assistantError.value = '';
    captureDownloadStatus.value = '';
    showCaptureDebugDetails.value = false;
    console.info('[capture-debug] event received', { imagePath: e.payload.imagePath, createdAt: e.payload.createdAt });
    revokeCapturePreviewUrl();
    let previewUrl = convertFileSrc(e.payload.imagePath);
    let previewBlobUrl: string | undefined;
    try {
      // 优先使用 blob URL 预览，绕过 WebView 对本地 asset 下载限制。
      void invoke<string>('read_image_file_base64', { path: e.payload.imagePath }).then((base64) => {
        const blob = base64ToBlob(base64, 'image/png');
        const blobUrl = URL.createObjectURL(blob);
        if (!captureDebug.value || captureDebug.value.imagePath !== e.payload.imagePath) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        if (captureDebug.value.previewBlobUrl && captureDebug.value.previewBlobUrl !== blobUrl) {
          URL.revokeObjectURL(captureDebug.value.previewBlobUrl);
        }
        captureDebug.value.previewBlobUrl = blobUrl;
        captureDebug.value.previewUrl = blobUrl;
        console.info('[capture-debug] blob preview ready', { imagePath: e.payload.imagePath, bytes: blob.size });
      }).catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        console.warn('[capture-debug] blob preview fallback to convertFileSrc', { imagePath: e.payload.imagePath, reason });
      });
    } catch {
      // ignore sync errors and keep convertFileSrc fallback
    }
    const payload: CaptureDebug = {
      imagePath: e.payload.imagePath,
      previewUrl,
      previewBlobUrl,
      ocrText: e.payload.ocrText,
      createdAt: e.payload.createdAt,
    };
    console.info('[capture-debug] preview URL prepared', { imagePath: payload.imagePath, previewUrl: payload.previewUrl });
    captureDebug.value = payload;
  });
  void listen<AssistantError>('assistant-error', (e) => {
    const stepMap: Record<string, string> = {
      'save-capture': '保存截图调试信息',
      'capture-or-ocr': '截图或OCR',
      'open-range-picker': '打开截图范围选择',
    };
    const step = stepMap[e.payload.step] ?? e.payload.step;
    console.error(`[assistant-error] ${step}: ${e.payload.reason}`);
    assistantError.value = `${step}失败：${e.payload.reason}`;
  });
});

onUnmounted(() => {
  window.removeEventListener('paste', onPaste, true);
  clearAll();
  revokeCapturePreviewUrl();
});
</script>

<template>
  <section class="intel-upload panel-inset" aria-label="情报图片识别">
    <div class="intel-upload-head">
      <h3 class="intel-upload-title">局内情报图片（本机识别，最多 {{ MAX_IMAGES }} 张）</h3>
      <button type="button" class="intel-upload-btn intel-upload-btn--secondary" @click="resetRecognitionState">
        清空本轮识别
      </button>
    </div>
    <p class="intel-upload-desc">
      可分批上传各回合截图；多张会合并填表。支持<strong>拖入虚线框</strong>、<strong>选择文件</strong>、<strong>粘贴区 Ctrl+V</strong>（Win+Shift+S 截图后很方便）。
    </p>

    <div
      ref="pasteZoneRef"
      class="intel-dropzone"
      data-intel-paste-zone
      tabindex="0"
      role="button"
      aria-label="图片上传与粘贴区"
      :class="{ 'intel-dropzone--over': dragOver, 'intel-dropzone--disabled': !canAddMore || disabled }"
      @drop="onDrop"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @paste="onPaste"
      @click="focusPasteZone"
    >
      <p v-if="canAddMore">将图片<strong>拖到此处</strong>，或</p>
      <p v-else>已达 {{ MAX_IMAGES }} 张上限，可删除后重新添加</p>
      <div class="intel-dropzone-actions">
        <button
          type="button"
          class="intel-upload-btn"
          :disabled="!canAddMore || disabled || busy"
          @click.stop="openFilePicker"
        >
          选择图片
        </button>
        <button
          type="button"
          class="intel-upload-btn intel-upload-btn--secondary"
          :disabled="!canAddMore || disabled || busy"
          @click.stop="pasteFromClipboardApi"
        >
          粘贴截图
        </button>
      </div>
      <input
        ref="fileInputRef"
        type="file"
        accept="image/*"
        multiple
        hidden
        @change="onFileChange"
      />
      <p class="intel-dropzone-hint">先点一下本区域（出现焦点框）再 Ctrl+V；或直接拖入图片文件</p>
    </div>

    <p v-if="pasteHint" class="intel-paste-hint">{{ pasteHint }}</p>
    <p v-if="assistantError" class="intel-assistant-error">{{ assistantError }}</p>

    <ul v-if="slots.length" class="intel-thumbs">
      <li v-for="(slot, index) in slots" :key="slot.id" class="intel-thumb">
        <img :src="slot.thumbUrl" :alt="slot.name" />
        <span class="intel-thumb-index">图 {{ index + 1 }}</span>
        <span v-if="slot.status === 'processing'" class="intel-thumb-badge intel-thumb-badge--wait">识别中</span>
        <span v-else-if="slot.status === 'done'" class="intel-thumb-badge intel-thumb-badge--ok">
          {{ slot.fieldsFound }} 项
        </span>
        <span v-else class="intel-thumb-badge intel-thumb-badge--err" :title="slot.error">失败</span>
        <button type="button" class="intel-thumb-remove" title="移除" @click="removeSlot(slot.id)">×</button>
      </li>
    </ul>

    <div v-if="captureDebug || (isDev && slots.length)" class="intel-capture-debug panel-inset">
      <div class="intel-capture-summary">
        <div>
          <p class="intel-capture-title">图片转文字排查</p>
          <p class="intel-dropzone-hint">默认收起；需要排查句式时再展开查看截图、OCR 原文和规范化文本。</p>
          <p v-if="captureDownloadStatus" class="intel-paste-hint">{{ captureDownloadStatus }}</p>
        </div>
        <div class="intel-capture-actions">
          <button
            v-if="captureDebug"
            type="button"
            class="intel-upload-btn intel-upload-btn--secondary"
            @click="downloadCaptureDebug"
          >
            保存到桌面
          </button>
          <button
            type="button"
            class="intel-upload-btn intel-upload-btn--secondary"
            @click="showCaptureDebugDetails = !showCaptureDebugDetails"
          >
            {{ showCaptureDebugDetails ? '收起排查' : '展开排查' }}
          </button>
        </div>
      </div>
      <template v-if="showCaptureDebugDetails">
        <template v-if="captureDebug">
          <p class="intel-debug-title">最近一次“截取屏幕”结果</p>
          <img class="intel-capture-preview" :src="captureDebug.previewUrl" alt="最近一次截图预览" />
          <p class="intel-debug-head">OCR 原文（用于定位问题）</p>
          <pre class="intel-debug-raw">{{ captureDebug.ocrText }}</pre>
          <p class="intel-debug-head">规范化后（规则实际匹配用）</p>
          <pre class="intel-debug-normalized">{{ normalizeOcrText(captureDebug.ocrText) }}</pre>
        </template>
        <div v-if="isDev && slots.length" class="intel-debug-box">
          <p class="intel-debug-title">上传图片 OCR 原文（按上传顺序）</p>
          <div v-for="(slot, index) in slots" :key="`${slot.id}-debug`" class="intel-debug-item">
            <p class="intel-debug-head">图 {{ index + 1 }} · {{ slot.name }}</p>
            <pre class="intel-debug-raw">{{ slot.ocrText || '(该图暂无 OCR 文本)' }}</pre>
            <p v-if="slot.ocrText" class="intel-debug-head">规范化后（规则实际匹配用）</p>
            <pre v-if="slot.ocrText" class="intel-debug-normalized">{{ normalizeOcrText(slot.ocrText) }}</pre>
          </div>
        </div>
      </template>
    </div>

    <div v-if="filledExtractRows.length" class="intel-extract-box">
      <p class="intel-extract-title">已从图片合并提取（请对照局内核对；下方表单可手改）</p>
      <dl class="intel-extract-list">
        <div v-for="row in filledExtractRows" :key="row.key" class="intel-extract-row">
          <dt>{{ row.label }}</dt>
          <dd>{{ row.value }}</dd>
        </div>
      </dl>
    </div>
    <p v-else-if="slots.some((s) => s.status === 'done')" class="intel-extract-empty">
      图片已识别，但未匹配到已知句式，请检查截图是否清晰或手动填写。
    </p>
  </section>
</template>
