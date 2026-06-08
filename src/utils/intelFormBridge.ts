import { emit } from '@tauri-apps/api/event';
import type { IntelFormPatch, IntelParseResult } from './parse-game-intel';
import { mergeIntelPatches } from './parse-game-intel';
import {
  loadIntelDisplayLabels,
  mergeIntelDisplayLabels,
  saveIntelDisplayLabels,
} from './intelFieldLabels';

const STORAGE_KEY = 'bidkingcalc-ahmed-form';
const INTEL_ACCUM_KEY = 'bidkingcalc-intel-accum';

export function loadAhmedFormFromStorage(): Record<string, string> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return null;
  }
}

export function saveAhmedFormToStorage(form: Record<string, string>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(form));
}

export function loadIntelAccum(): IntelFormPatch {
  try {
    const raw = localStorage.getItem(INTEL_ACCUM_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as IntelFormPatch;
    return parsed;
  } catch {
    return {};
  }
}

export function saveIntelAccum(patch: IntelFormPatch): void {
  localStorage.setItem(INTEL_ACCUM_KEY, JSON.stringify(patch));
}

export type IntelPublishPayload = {
  patch: IntelFormPatch;
  displayLabels: Partial<Record<keyof IntelFormPatch, string>>;
  mode: 'merge' | 'replace';
};

/** 合并到累计情报并广播给主窗口。 */
export async function publishIntelParseResult(
  result: IntelParseResult,
  mode: 'merge' | 'replace' = 'merge',
): Promise<IntelPublishPayload> {
  const nextPatch = mode === 'replace' ? { ...result.patch } : mergeIntelPatches(loadIntelAccum(), result.patch);
  const nextLabels =
    mode === 'replace'
      ? { ...result.displayLabels }
      : mergeIntelDisplayLabels(loadIntelDisplayLabels(), result.displayLabels);
  saveIntelAccum(nextPatch);
  saveIntelDisplayLabels(nextLabels);
  const payload: IntelPublishPayload = { patch: nextPatch, displayLabels: nextLabels, mode };
  await emit('intel-parsed', payload);
  return payload;
}

/** @deprecated 使用 publishIntelParseResult */
export async function publishIntelPatch(incoming: IntelFormPatch): Promise<IntelFormPatch> {
  const r = await publishIntelParseResult({ patch: incoming, displayLabels: {} }, 'merge');
  return r.patch;
}

/** 清空累计识别缓存，并广播给界面。 */
export async function clearIntelAccumState(): Promise<void> {
  saveIntelAccum({});
  saveIntelDisplayLabels({});
  await emit<IntelPublishPayload>('intel-parsed', { patch: {}, displayLabels: {}, mode: 'replace' });
}

export function applyIntelPatchToForm(
  form: Record<string, string>,
  patch: IntelFormPatch,
): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && value.trim() !== '') {
      form[key] = value.trim();
    }
  }
  saveAhmedFormToStorage(form);
}
