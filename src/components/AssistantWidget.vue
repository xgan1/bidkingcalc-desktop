<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { captureScreenAndRecognize } from '../utils/intelPipeline';
import { clearIntelAccumState } from '../utils/intelFormBridge';
import { getPossibleCounts } from '../utils/calculators';

type Mode = 'bar' | 'peek' | 'detail';

type Combo = { red: number; orange: number; purple: number };
type ValueCombo = Combo & { value: number };
type GridCombo = { redGridSlots: number | null; orangeGridSlots: number | null };
type GridValueCombo = GridCombo & { value: number | null };

type IntelSnapshot = {
  form: Record<string, string>;
  result: {
    expectedCombo: Combo | null;
    expectedValue: number | null;
    expectedGridCombo: GridCombo | null;
    expectedGridValue: number | null;
    orangeList: number[];
    purpleList: number[];
    redList: number[];
    minValueCombo: Combo | null;
    maxValueCombo: Combo | null;
    samples: ValueCombo[];
    gridSamples: GridValueCombo[];
    minValue: number | null;
    maxValue: number | null;
    remain: number | null;
    remainUpperBound: number | null;
    gridSlotInferenceActive: boolean;
  };
};

const mode = ref<Mode>('bar');
const viewMode = ref<'round' | 'color'>('color');
const busy = ref(false);
const status = ref('');
const snapshot = ref<IntelSnapshot | null>(null);

// Hover：移入至少露出窄条三按钮（peek）；另记住大面板是否展开（detail vs peek）。
const HOVER_LEAVE_MS = 220;
let hoverLeaveTimer: number | null = null;
/** 离开前是窄条(peek)还是大面板(detail)；移入时 bar 必先到 peek，再按此恢复是否展开 */
let preferredPanelOnLeave: 'peek' | 'detail' = 'peek';

// 多个 listen 解绑。
let unlistenSnapshot: (() => void) | null = null;
let unlistenReset: (() => void) | null = null;
let unlistenRangeSaved: (() => void) | null = null;
let unlistenRangeCancelled: (() => void) | null = null;

// ---- 模式切换 ---------------------------------------------------------------

async function setMode(next: Mode) {
  if (mode.value === next) return;
  mode.value = next;
  try {
    await invoke('set_assistant_mode', { mode: next });
  } catch (e) {
    console.error('[assistant] set_assistant_mode failed', e);
  }
}

function clearLeaveTimer() {
  if (hoverLeaveTimer !== null) {
    window.clearTimeout(hoverLeaveTimer);
    hoverLeaveTimer = null;
  }
}

function onWindowEnter() {
  clearLeaveTimer();
  if (mode.value !== 'bar') return;
  // 移入一律先露出三按钮；若上次离开前是大面板则直接恢复 detail
  void setMode(preferredPanelOnLeave === 'detail' ? 'detail' : 'peek');
}

function onWindowLeave() {
  if (hoverLeaveTimer === null) {
    hoverLeaveTimer = window.setTimeout(() => {
      hoverLeaveTimer = null;
      if (mode.value === 'detail' || mode.value === 'peek') {
        preferredPanelOnLeave = mode.value === 'detail' ? 'detail' : 'peek';
        void setMode('bar');
      }
    }, HOVER_LEAVE_MS);
  }
}

function onExpandClick() {
  if (mode.value === 'detail') {
    preferredPanelOnLeave = 'peek';
    void setMode('peek');
    return;
  }
  preferredPanelOnLeave = 'detail';
  void setMode('detail');
}

function onButtonMouseDown() {
  clearLeaveTimer();
}

// ---- 截图相关（保留原逻辑）-------------------------------------------------

async function doCapture() {
  if (busy.value) return;
  busy.value = true;
  void emit('assistant-busy', { busy: true });
  status.value = '识别中…';
  try {
    const result = await captureScreenAndRecognize();
    const n = Object.values(result.merged).filter(
      (v) => v !== undefined && String(v).trim() !== '',
    ).length;
    status.value = `识别成功（${n} 项）`;
    if (result.screenshotBase64) {
      try {
        const imagePath = await invoke<string>('write_capture_debug_png', {
          base64Png: result.screenshotBase64,
        });
        const payload = {
          imagePath,
          ocrText: result.ocrText,
          createdAt: new Date().toISOString(),
        };
        await emit('assistant-capture-debug-ready', payload);
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        await emit('assistant-error', { step: 'save-capture', reason });
      }
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error('assistant capture failed:', reason);
    await emit('assistant-error', { step: 'capture-or-ocr', reason });
    status.value = '失败';
  } finally {
    busy.value = false;
    void emit('assistant-busy', { busy: false });
  }
}

async function pickCaptureRange() {
  if (busy.value) return;
  busy.value = true;
  void emit('assistant-busy', { busy: true });
  status.value = '打开截图范围…';
  try {
    await invoke('open_capture_region_picker');
    status.value = '请在弹窗中选择范围';
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error('pickCaptureRange failed:', reason);
    await emit('assistant-error', { step: 'open-range-picker', reason });
    status.value = '打开截图范围失败';
  } finally {
    busy.value = false;
    void emit('assistant-busy', { busy: false });
  }
}

// ---- 编辑表单字段（detail 面板的 input 失焦时调）---------------------------

function onFieldEdit(field: string, value: string) {
  void emit('intel-form-patch', { field, value });
}

async function clearIntelInputs() {
  await clearIntelAccumState();
  status.value = '已清零输入项';
}

// ---- 数据派生（给模板用）---------------------------------------------------

const f = computed(() => snapshot.value?.form ?? {});
const r = computed(() => snapshot.value?.result ?? null);

const hasAnyData = computed(() => {
  if (!snapshot.value) return false;
  // 只要有任一个 OCR 字段被填了，就算有数据。
  const probeKeys = [
    'totalItems',
    'wgAvg',
    'wgSlots',
    'wgFixedCount',
    'orangeAvg',
    'blueCount',
    'purpleAvg',
    'collectionTotalGridSlots',
    'collectionAvgGrid',
  ] as const;
  return probeKeys.some((k) => (f.value[k] ?? '').trim() !== '');
});

const wgPossibleCounts = computed(() => {
  const fixedRaw = (f.value.wgFixedCount ?? '').trim();
  if (fixedRaw) {
    const fixed = Number.parseInt(fixedRaw, 10);
    return Number.isFinite(fixed) && fixed >= 0 ? [fixed] : [];
  }
  const avgRaw = (f.value.wgAvg ?? '').trim();
  const totalSlotsRaw = (f.value.wgSlots ?? '').trim();
  if (!avgRaw) {
    return [];
  }
  const avg = Number.parseFloat(avgRaw);
  if (!Number.isFinite(avg) || avg === 0) {
    return [];
  }
  if (totalSlotsRaw) {
    const totalSlots = Number.parseFloat(totalSlotsRaw);
    return Number.isFinite(totalSlots) ? [Math.round(totalSlots / avg)] : [];
  }
  return getPossibleCounts(avg, 'truncate', 40, avgRaw);
});

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

const wgDisplayCounts = computed(() => {
  const candidates = wgPossibleCounts.value;
  const totalItems = Number.parseInt((f.value.totalItems ?? '').trim(), 10);
  const blueCount = Number.parseInt((f.value.blueCount ?? '').trim(), 10);
  const orangeList = r.value?.orangeList ?? [];
  const purpleList = r.value?.purpleList ?? [];
  if (
    candidates.length === 0 ||
    !Number.isFinite(totalItems) ||
    !Number.isFinite(blueCount)
  ) {
    return candidates;
  }

  const minOrange = orangeList.length > 0 ? Math.min(...orangeList) : 0;
  const minPurple = purpleList.length > 0 ? Math.min(...purpleList) : 0;
  const maxByKnownColorMinimums = totalItems - blueCount - minOrange - minPurple;
  let filtered = candidates.filter((wgCount) => wgCount >= 0 && wgCount <= maxByKnownColorMinimums);

  if (orangeList.length > 0 && purpleList.length > 0) {
    filtered = filtered.filter((wgCount) => {
    const remain = totalItems - blueCount - wgCount;
    if (remain < 0) {
      return false;
    }
    return orangeList.some((orange) =>
      purpleList.some((purple) => remain - orange - purple >= 0),
    );
    });
  }
  return filtered.length > 0 ? uniqueSorted(filtered) : candidates;
});

const canSkipWgSlotsTool = computed(() => {
  return (
    !(f.value.wgSlots ?? '').trim() &&
    !(f.value.wgFixedCount ?? '').trim() &&
    wgPossibleCounts.value.length > 1 &&
    wgDisplayCounts.value.length === 1
  );
});

function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return Math.round(n).toString();
}

function fmtWan(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  if (Math.abs(n) >= 10000) return (n / 10000).toFixed(2) + ' 万';
  return Math.round(n).toString();
}

function sampleKey(item: ValueCombo): string {
  return `${item.red}-${item.orange}-${item.purple}-${Math.round(item.value)}`;
}

function gridSampleKey(item: GridValueCombo): string {
  return `${item.redGridSlots ?? '-'}-${item.orangeGridSlots ?? '-'}-${Math.round(item.value ?? 0)}`;
}

function fmtGrid(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return Math.round(n).toString();
}

function fmtCandidates(values: number[] | null | undefined): string {
  if (!values || values.length === 0) return '暂无';
  if (values.length <= 12) return values.join(' / ');
  return `${values.slice(0, 12).join(' / ')} … 共 ${values.length} 个`;
}

const redCountDisplay = computed(() => {
  return fmtNum(r.value?.expectedCombo?.red ?? null);
});

// ---- 生命周期 -------------------------------------------------------------

onMounted(async () => {
  void invoke('set_assistant_mode', { mode: 'bar' });

  unlistenSnapshot = await listen<IntelSnapshot>('intel-snapshot', (event) => {
    snapshot.value = event.payload;
  });

  unlistenReset = await listen('assistant-reset', () => {
    status.value = '';
    busy.value = false;
  });

  unlistenRangeSaved = await listen<{ saved: boolean }>('capture-region-saved', () => {
    status.value = '已更新截图范围';
  });

  unlistenRangeCancelled = await listen('capture-region-cancelled', () => {
    status.value = '已取消截图范围';
  });
});

onUnmounted(() => {
  clearLeaveTimer();
  if (unlistenSnapshot) unlistenSnapshot();
  if (unlistenReset) unlistenReset();
  if (unlistenRangeSaved) unlistenRangeSaved();
  if (unlistenRangeCancelled) unlistenRangeCancelled();
  void invoke('set_assistant_mode', { mode: 'bar' });
});
</script>

<template>
  <div
    class="assistant-root"
    :class="`mode-${mode}`"
    @mouseenter="onWindowEnter"
    @mouseleave="onWindowLeave"
  >
    <!-- 长条 (永远显示) -->
    <div class="bar">
      <div class="bar-strip" aria-hidden="true"></div>
      <div
        class="bar-handle bar-expand-btn"
        :title="mode === 'detail' ? '收缩到右侧窄条' : '展开大面板'"
        @mousedown="onButtonMouseDown"
        @click="onExpandClick"
      >
        <span aria-hidden="true">{{ mode === 'detail' ? '>>' : '<<' }}</span>
      </div>
      <button
        type="button"
        class="bar-btn bar-btn--primary bar-btn--compact"
        :class="{ 'bar-btn--loading': busy }"
        :disabled="busy"
        :aria-busy="busy"
        @mousedown="onButtonMouseDown"
        @click="doCapture"
      >
        <span v-if="busy" class="bar-spinner" aria-hidden="true"></span>
        <span>{{ busy ? '识别中' : '截图' }}</span>
      </button>
      <button
        type="button"
        class="bar-btn bar-btn--compact bar-btn--range"
        :disabled="busy"
        title="重新选择屏幕中的截图范围"
        @mousedown="onButtonMouseDown"
        @click="pickCaptureRange"
      >
        <span>截图范围</span>
      </button>
    </div>

    <!-- 详情面板 (仅 detail 模式) -->
    <div v-if="mode === 'detail'" class="detail">
      <div class="round-toolbar">
        <div class="round-toolbar-summary">
          <span class="dot dot--red" aria-hidden="true"></span> 红：{{ redCountDisplay }}
          <span class="dot dot--orange" aria-hidden="true"></span> 橙：{{ fmtNum(r?.expectedCombo?.orange ?? null) }}
          <span class="dot dot--purple" aria-hidden="true"></span> 紫：{{ fmtNum(r?.expectedCombo?.purple ?? null) }}
        </div>
        <div class="round-toolbar-actions">
          <button
            type="button"
            class="round-clear-btn"
            :disabled="busy"
            @click="viewMode = viewMode === 'round' ? 'color' : 'round'"
          >
            View Change：{{ viewMode === 'round' ? '切到颜色分组' : '切到回合分组' }}
          </button>
          <button type="button" class="round-clear-btn" :disabled="busy" @click="clearIntelInputs">清零</button>
        </div>
      </div>

      <fieldset class="detail-lockable" :disabled="busy">
      <div v-if="viewMode === 'round'" class="round-panel round-panel--one">
        <h4>第一回合</h4>
        <div class="round-grid">
          <label>
            <span>总藏品数量（技能）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.totalItems ?? ''"
              @change="onFieldEdit('totalItems', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>白绿平均格数（道具）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.wgAvg ?? ''"
              @change="onFieldEdit('wgAvg', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>白绿确定数量（可选）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.wgFixedCount ?? ''"
              @change="onFieldEdit('wgFixedCount', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>

      <div v-if="viewMode === 'round'" class="round-panel round-panel--two">
        <h4>第二回合</h4>
        <div class="round-grid">
          <label>
            <span>橙色平均格数（技能）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.orangeAvg ?? ''"
              @change="onFieldEdit('orangeAvg', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>蓝色总数量（道具）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.blueCount ?? ''"
              @change="onFieldEdit('blueCount', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>橙色平均价值（可选）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.orangeAvgValue ?? ''"
              @change="onFieldEdit('orangeAvgValue', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>橙色确定数量（可选）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.orangeFixedCount ?? ''"
              @change="onFieldEdit('orangeFixedCount', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>橙色总格数（可选）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.orangeTotalSlots ?? ''"
              @change="onFieldEdit('orangeTotalSlots', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>

      <div v-if="viewMode === 'round'" class="round-panel round-panel--three">
        <h4>第三回合</h4>
        <div class="round-grid">
          <label>
            <span>紫色平均格数（技能）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.purpleAvg ?? ''"
              @change="onFieldEdit('purpleAvg', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>白绿总占位（道具）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.wgSlots ?? ''"
              @change="onFieldEdit('wgSlots', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>紫色平均价值（可选）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.purpleAvgValue ?? ''"
              @change="onFieldEdit('purpleAvgValue', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>紫色确定数量（可选）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.purpleFixedCount ?? ''"
              @change="onFieldEdit('purpleFixedCount', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>紫色总格数（可选）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.purpleTotalSlots ?? ''"
              @change="onFieldEdit('purpleTotalSlots', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>

      <div v-if="viewMode === 'round'" class="round-panel round-panel--four">
        <h4>第四回合（可选）</h4>
        <div class="round-grid">
          <label>
            <span>蓝色藏品平均格数（技能）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.blueCollectionAvgGrid ?? ''"
              @change="onFieldEdit('blueCollectionAvgGrid', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>总藏品总格数（道具）</span>
            <input
              type="text"
              inputmode="numeric"
              :value="f.collectionTotalGridSlots ?? ''"
              @change="onFieldEdit('collectionTotalGridSlots', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label>
            <span>总藏品平均格数（可选）</span>
            <input
              type="text"
              inputmode="decimal"
              :value="f.collectionAvgGrid ?? ''"
              @change="onFieldEdit('collectionAvgGrid', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>

      <div v-else class="color-detail">
        <div class="red-summary">
          <span class="dot dot--red" aria-hidden="true"></span>
          <span class="red-summary-title">红色</span>
          <span class="red-summary-item">
            <span>可能数量</span>
            <strong>{{ fmtCandidates(r?.redList) }}</strong>
          </span>
          <span class="red-summary-item">
            <span>期望格数</span>
            <strong>{{ fmtGrid(r?.expectedGridCombo?.redGridSlots ?? null) }}</strong>
          </span>
        </div>
        <div class="detail-grid">
        <div class="card card--total">
          <div class="card-title">
            <span class="dot dot--total" aria-hidden="true"></span>
            <span>总藏品</span>
            <span class="card-summary">{{ f.totalItems ?? '-' }}</span>
          </div>
          <div class="card-fields">
            <label>
              <span>总藏品数量（技能）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.totalItems ?? ''"
                @change="onFieldEdit('totalItems', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>总藏品总格数（道具）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.collectionTotalGridSlots ?? ''"
                @change="onFieldEdit('collectionTotalGridSlots', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>总藏品平均格数（可选）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.collectionAvgGrid ?? ''"
                @change="onFieldEdit('collectionAvgGrid', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
        </div>

        <div class="card card--orange">
          <div class="card-title">
            <span class="dot dot--orange" aria-hidden="true"></span>
            <span>橙色（金）</span>
            <span class="card-summary">件数：{{ fmtNum(r?.expectedCombo?.orange ?? null) }}</span>
          </div>
          <div class="card-fields card-fields--two">
            <label>
              <span>平均格数（技能）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.orangeAvg ?? ''"
                @change="onFieldEdit('orangeAvg', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>平均价值（可选）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.orangeAvgValue ?? ''"
                @change="onFieldEdit('orangeAvgValue', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>确定数量（可选）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.orangeFixedCount ?? ''"
                @change="onFieldEdit('orangeFixedCount', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>总格数（可选）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.orangeTotalSlots ?? ''"
                @change="onFieldEdit('orangeTotalSlots', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div class="candidate-box candidate-box--orange">
            <span>可能数量</span>
            <strong>{{ fmtCandidates(r?.orangeList) }}</strong>
          </div>
        </div>

        <div class="card card--purple card--md">
          <div class="card-title">
            <span class="dot dot--purple" aria-hidden="true"></span>
            <span>紫色</span>
            <span class="card-summary">件数：{{ fmtNum(r?.expectedCombo?.purple ?? null) }}</span>
          </div>
          <div class="card-fields card-fields--two">
            <label>
              <span>平均格数（技能）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.purpleAvg ?? ''"
                @change="onFieldEdit('purpleAvg', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>平均价值（可选）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.purpleAvgValue ?? ''"
                @change="onFieldEdit('purpleAvgValue', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>确定数量（可选）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.purpleFixedCount ?? ''"
                @change="onFieldEdit('purpleFixedCount', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>总格数（可选）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.purpleTotalSlots ?? ''"
                @change="onFieldEdit('purpleTotalSlots', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div class="candidate-box candidate-box--purple">
            <span>可能数量</span>
            <strong>{{ fmtCandidates(r?.purpleList) }}</strong>
          </div>
        </div>

        <div class="card card--blue card--md">
          <div class="card-title">
            <span class="dot dot--blue" aria-hidden="true"></span>
            <span>蓝色</span>
          </div>
          <div class="card-fields">
            <label>
              <span>总数量（道具）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.blueCount ?? ''"
                @change="onFieldEdit('blueCount', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>平均格数（技能）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.blueCollectionAvgGrid ?? ''"
                @change="onFieldEdit('blueCollectionAvgGrid', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
        </div>

        <div class="card card--wg card--md card--full">
          <div class="card-title">
            <span class="dot dot--wg" aria-hidden="true"></span>
            <span>白 + 绿</span>
          </div>
          <div class="card-fields card-fields--inline">
            <label>
              <span>白绿平均格数（道具）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.wgAvg ?? ''"
                @change="onFieldEdit('wgAvg', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>白绿总占位（道具）</span>
              <input
                type="text"
                inputmode="decimal"
                :value="f.wgSlots ?? ''"
                @change="onFieldEdit('wgSlots', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label>
              <span>确定数量（可选）</span>
              <input
                type="text"
                inputmode="numeric"
                :value="f.wgFixedCount ?? ''"
                @change="onFieldEdit('wgFixedCount', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div v-if="wgDisplayCounts.length > 0" class="candidate-box candidate-box--wg">
            <span>{{ wgDisplayCounts.length === 1 ? '确定数量' : '可能数量' }}</span>
            <strong>{{ fmtCandidates(wgDisplayCounts) }}</strong>
          </div>
          <p v-if="canSkipWgSlotsTool" class="candidate-save-tip">
            已能确定白绿数量为 {{ wgDisplayCounts[0] }}，本局可先省下“白绿总占位”道具。
          </p>
        </div>
        </div>
      </div>

      <!-- 预测结果 -->
      <div class="predict">
        <div class="predict-title">最优分配预测</div>
        <template v-if="hasAnyData && r">
          <div class="predict-estimates">
            <section class="predict-estimate-card predict-estimate-card--count">
              <div class="predict-samples-title">件数估值</div>
              <div class="predict-row predict-row--main">
                <span class="predict-tag">期望</span>
                <span class="predict-chip">
                  <span class="dot dot--red" aria-hidden="true"></span>
                  {{ fmtNum(r.expectedCombo?.red ?? null) }}
                </span>
                <span class="predict-chip">
                  <span class="dot dot--orange" aria-hidden="true"></span>
                  {{ fmtNum(r.expectedCombo?.orange ?? null) }}
                </span>
                <span class="predict-chip">
                  <span class="dot dot--purple" aria-hidden="true"></span>
                  {{ fmtNum(r.expectedCombo?.purple ?? null) }}
                </span>
                <span class="predict-value">{{ fmtWan(r.expectedValue) }}</span>
              </div>
              <div v-if="r.samples.length > 0" class="predict-samples">
                <div
                  v-for="item in r.samples"
                  :key="sampleKey(item)"
                  class="predict-row predict-row--sample"
                >
                  <span class="predict-value predict-value--sample">{{ fmtWan(item.value) }}</span>
                  <span class="predict-chip">
                    <span class="dot dot--red" aria-hidden="true"></span>
                    {{ item.red }}
                  </span>
                  <span class="predict-chip">
                    <span class="dot dot--orange" aria-hidden="true"></span>
                    {{ item.orange }}
                  </span>
                  <span class="predict-chip">
                    <span class="dot dot--purple" aria-hidden="true"></span>
                    {{ item.purple }}
                  </span>
                </div>
              </div>
            </section>

            <section v-if="r.gridSlotInferenceActive" class="predict-estimate-card predict-estimate-card--grid">
              <div class="predict-samples-title">格数估值</div>
              <div v-if="r.expectedGridCombo" class="predict-row predict-row--main">
                <span class="predict-tag">期望</span>
                <span class="predict-chip" title="红色总格数">
                  <span class="predict-square predict-square--red" aria-hidden="true"></span>
                  {{ fmtGrid(r.expectedGridCombo.redGridSlots) }}
                </span>
                <span class="predict-chip" title="橙色总格数">
                  <span class="predict-square predict-square--orange" aria-hidden="true"></span>
                  {{ fmtGrid(r.expectedGridCombo.orangeGridSlots) }}
                </span>
                <span class="predict-value">{{ fmtWan(r.expectedGridValue) }}</span>
              </div>
              <div v-if="r.gridSamples.length > 0" class="predict-samples">
                <div
                  v-for="item in r.gridSamples"
                  :key="gridSampleKey(item)"
                  class="predict-row predict-row--sample"
                >
                  <span class="predict-value predict-value--sample">{{ fmtWan(item.value) }}</span>
                  <span class="predict-chip" title="红色总格数">
                    <span class="predict-square predict-square--red" aria-hidden="true"></span>
                    {{ fmtGrid(item.redGridSlots) }}
                  </span>
                  <span class="predict-chip" title="橙色总格数">
                    <span class="predict-square predict-square--orange" aria-hidden="true"></span>
                    {{ fmtGrid(item.orangeGridSlots) }}
                  </span>
                </div>
              </div>
            </section>
            <section v-else class="predict-estimate-card predict-estimate-card--grid predict-estimate-card--empty">
              <div class="predict-samples-title">格数估值</div>
              <div class="predict-empty predict-empty--compact">第四轮信息填齐后显示红/橙格数期望。</div>
            </section>
          </div>
        </template>
        <div v-else class="predict-empty">
          暂无信息——先点 <strong>全屏截取</strong> 让 OCR 填入数据，或在主窗口手动填表。
        </div>
      </div>
      </fieldset>

      <p v-if="status" class="detail-status">{{ status }}</p>
    </div>
  </div>
</template>
