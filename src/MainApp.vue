<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import CountInferenceSection from './components/CountInferenceSection.vue';
import GameEstimatorSection from './components/GameEstimatorSection.vue';
import IntelImageUpload from './components/IntelImageUpload.vue';
import AboutSection from './components/AboutSection.vue';
import InlineRangePicker from './components/InlineRangePicker.vue';
import { emit as tauriEmit, listen } from '@tauri-apps/api/event';
import type { IntelPublishPayload } from './utils/intelFormBridge';
import { applyIntelPatchToForm, clearIntelAccumState, loadIntelAccum } from './utils/intelFormBridge';
import { saveCaptureRegion, type CaptureRegion } from './utils/captureRegion';
import {
  applyOcrEnginePreference,
  fetchOcrEngineStatus,
  initOcrEnginePreferenceFromStorage,
  nextOcrEnginePreference,
  OCR_ENGINE_LABELS,
} from './utils/ocrEngine';

type ModuleTab = 'victor' | 'ahmed' | 'about';
const activeTab = ref<ModuleTab>('ahmed');
const assistantBusy = ref(false);

type ThemeMode = 'light' | 'dark';
const themeMode = ref<ThemeMode>('light');
const OCR_PATCH_FIELDS = [
  'totalItems',
  'wgAvg',
  'wgSlots',
  'wgFixedCount',
  'orangeAvg',
  'orangeAvgValue',
  'orangeFixedCount',
  'orangeTotalSlots',
  'blueCount',
  'purpleAvg',
  'purpleAvgValue',
  'purpleFixedCount',
  'purpleTotalSlots',
  'collectionTotalGridSlots',
  'collectionAvgGrid',
  'blueCollectionAvgGrid',
] as const;

const gameSectionRef = ref<InstanceType<typeof GameEstimatorSection> | null>(null);
const isDev = import.meta.env.DEV;

const pickerBase64 = ref<string>('');
let unlistenPickerOpen: (() => void) | null = null;
let unlistenAssistantBusy: (() => void) | null = null;

async function handlePickerConfirm(region: CaptureRegion) {
  try {
    await saveCaptureRegion(region);
  } catch (e) {
    console.error('[range-picker] save region failed', e);
  }
  pickerBase64.value = '';
  void tauriEmit('capture-region-saved', { saved: true });
}

function handlePickerCancel() {
  pickerBase64.value = '';
  void tauriEmit('capture-region-cancelled');
}

onMounted(async () => {
  // 桌面版每次启动都从干净状态开始，避免上一轮缓存造成误判。
  localStorage.removeItem('bidkingcalc-ahmed-form');
  localStorage.removeItem('bidkingcalc-intel-accum');
  localStorage.removeItem('bidkingcalc-intel-display-labels');
  localStorage.removeItem('bidkingcalc-last-capture-debug');
  await clearIntelAccumState();

  const storedTheme = localStorage.getItem('theme-mode');
  if (storedTheme === 'light' || storedTheme === 'dark') {
    themeMode.value = storedTheme;
  } else {
    themeMode.value = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  void listen<IntelPublishPayload>('intel-parsed', async (event) => {
    await nextTick();
    const form = gameSectionRef.value?.getForm();
    if (form) {
      if (event.payload.mode === 'replace') {
        OCR_PATCH_FIELDS.forEach((k) => {
          form[k] = '';
        });
      }
      applyIntelPatchToForm(form, event.payload.patch);
    }
  });

  unlistenPickerOpen = await listen<{ base64: string }>('range-picker-open-inline', (event) => {
    pickerBase64.value = event.payload.base64 ?? '';
  });

  unlistenAssistantBusy = await listen<{ busy: boolean }>('assistant-busy', (event) => {
    assistantBusy.value = event.payload.busy;
  });

  await nextTick();
  const accum = loadIntelAccum();
  const form = gameSectionRef.value?.getForm();
  if (form && Object.keys(accum).length > 0) {
    applyIntelPatchToForm(form, accum);
  }

  if (isDev) {
    try {
      await initOcrEnginePreferenceFromStorage();
    } catch (e) {
      console.warn('[ocr-engine] restore preference failed', e);
    }
    window.addEventListener('keydown', handleDevOcrHotkey);
  }
});

watch(
  themeMode,
  (value) => {
    document.documentElement.setAttribute('data-theme', value);
    localStorage.setItem('theme-mode', value);
  },
  { immediate: true },
);

async function handleDevOcrHotkey(event: KeyboardEvent) {
  if (!isDev || !event.ctrlKey || !event.shiftKey || event.key.toLowerCase() !== 'o') {
    return;
  }
  event.preventDefault();
  try {
    const status = await fetchOcrEngineStatus();
    const next = nextOcrEnginePreference(status.preference);
    await applyOcrEnginePreference(next);
    console.info(`[ocr-engine] switched to ${OCR_ENGINE_LABELS[next]}`);
    window.dispatchEvent(new CustomEvent('bidkingcalc-ocr-engine-changed'));
  } catch (e) {
    console.error('[ocr-engine] hotkey switch failed', e);
  }
}

onUnmounted(() => {
  if (isDev) {
    window.removeEventListener('keydown', handleDevOcrHotkey);
  }
  if (unlistenPickerOpen) {
    unlistenPickerOpen();
    unlistenPickerOpen = null;
  }
  if (unlistenAssistantBusy) {
    unlistenAssistantBusy();
    unlistenAssistantBusy = null;
  }
});

function toggleTheme(): void {
  themeMode.value = themeMode.value === 'light' ? 'dark' : 'light';
}
</script>

<template>
  <main class="container">
    <header class="page-header">
      <h1>竞拍之王计算器</h1>
      <div class="header-actions">
        <span class="desktop-badge">桌面版 · 数据不出本机</span>
        <button type="button" class="theme-toggle" @click="toggleTheme">
          {{ themeMode === 'dark' ? '浅色主题' : '深色主题' }}
        </button>
      </div>
    </header>

    <p class="desktop-intro">
      本机识别、不上传数据。右上角小圆点可<strong>快速截屏</strong>；石油王页可<strong>统一上传最多 4 张</strong>情报图（拖入 / 选择 / Ctrl+V）。
      在线轻量版见 <a href="https://bidkingcalc.com/" target="_blank" rel="noopener">bidkingcalc.com</a>。
    </p>

    <div class="tab-bar" role="tablist" aria-label="模块切换">
      <button
        type="button"
        class="tab-btn"
        role="tab"
        :aria-selected="activeTab === 'victor'"
        :class="{ active: activeTab === 'victor' }"
        @click="activeTab = 'victor'"
      >
        维克托（老头）
      </button>
      <button
        type="button"
        class="tab-btn"
        role="tab"
        :aria-selected="activeTab === 'ahmed'"
        :class="{ active: activeTab === 'ahmed' }"
        @click="activeTab = 'ahmed'"
      >
        石油王
      </button>
      <button
        type="button"
        class="tab-btn tab-btn--about"
        role="tab"
        :aria-selected="activeTab === 'about'"
        :class="{ active: activeTab === 'about' }"
        @click="activeTab = 'about'"
      >
        说明
      </button>
    </div>

    <section class="panel module-shell">
      <div v-show="activeTab === 'victor'" class="tab-content">
        <h2>维克托（老头）</h2>
        <CountInferenceSection title="平均格数（小数点后两位）" input-label="平均格数" mode="truncate" />
        <CountInferenceSection title="平均价值（小数点后两位）" input-label="平均价值" mode="round" />
      </div>

      <div v-show="activeTab === 'ahmed'" class="tab-content">
        <IntelImageUpload :disabled="assistantBusy" />
        <GameEstimatorSection ref="gameSectionRef" :disabled="assistantBusy" />
      </div>

      <div v-show="activeTab === 'about'" class="tab-content tab-content--about">
        <AboutSection />
      </div>
    </section>

    <InlineRangePicker
      v-if="pickerBase64"
      :base64="pickerBase64"
      @confirm="handlePickerConfirm"
      @cancel="handlePickerCancel"
    />
  </main>
</template>

<style scoped>
.desktop-badge {
  font-size: 0.8rem;
  color: var(--muted, #666);
  margin-right: 0.5rem;
}
.desktop-intro {
  margin: 0 0 1rem;
  font-size: 0.9rem;
  line-height: 1.5;
}
</style>
