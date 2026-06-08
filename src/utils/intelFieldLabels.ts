import type { IntelFormPatch } from './parse-game-intel';

/** 默认识别结果展示（无局内原文时的兜底）。 */
export const INTEL_FIELD_LABELS: Record<keyof IntelFormPatch, string> = {
  totalItems: '总藏品数量',
  wgAvg: '白绿平均格数',
  wgSlots: '白绿总占位',
  wgFixedCount: '白绿确定数量',
  orangeAvg: '橙色平均格数',
  orangeAvgValue: '橙色平均价值',
  orangeFixedCount: '橙色确定数量',
  orangeTotalSlots: '橙色总格数',
  blueCount: '蓝色总数量',
  purpleAvg: '紫色平均格数',
  purpleAvgValue: '紫色平均价值',
  purpleFixedCount: '紫色确定数量',
  purpleTotalSlots: '紫色总格数',
  collectionTotalGridSlots: '总藏品总格数',
  collectionAvgGrid: '总藏品平均格数',
  blueCollectionAvgGrid: '蓝色平均格数',
};

export const INTEL_FIELD_ORDER: (keyof IntelFormPatch)[] = [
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
];

const DISPLAY_LABEL_ACCUM_KEY = 'bidkingcalc-intel-display-labels';

export function loadIntelDisplayLabels(): Partial<Record<keyof IntelFormPatch, string>> {
  try {
    const raw = localStorage.getItem(DISPLAY_LABEL_ACCUM_KEY);
    if (!raw) {
      return {};
    }
    return JSON.parse(raw) as Partial<Record<keyof IntelFormPatch, string>>;
  } catch {
    return {};
  }
}

export function saveIntelDisplayLabels(labels: Partial<Record<keyof IntelFormPatch, string>>): void {
  localStorage.setItem(DISPLAY_LABEL_ACCUM_KEY, JSON.stringify(labels));
}

export function mergeIntelDisplayLabels(
  base: Partial<Record<keyof IntelFormPatch, string>>,
  incoming: Partial<Record<keyof IntelFormPatch, string>>,
): Partial<Record<keyof IntelFormPatch, string>> {
  return { ...base, ...incoming };
}
