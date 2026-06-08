import { invoke } from '@tauri-apps/api/core';

export type OcrEnginePreference = 'auto' | 'rapid' | 'paddle';

export type OcrEngineStatus = {
  preference: OcrEnginePreference;
  active_label: string | null;
  active_program: string | null;
  rapid_available: boolean;
  paddle_available: boolean;
};

const STORAGE_KEY = 'bidkingcalc-ocr-engine-pref';

export const OCR_ENGINE_LABELS: Record<OcrEnginePreference, string> = {
  auto: '自动（优先压缩包）',
  rapid: '压缩包 ONNX',
  paddle: '完整包 Paddle',
};

export const OCR_ACTIVE_LABELS: Record<string, string> = {
  'rapidocr-onnx-bundled': '压缩包 · 已打包 exe',
  'rapidocr-onnx-resource': '压缩包 · 安装目录',
  'rapidocr-onnx-dev': '压缩包 · Python 开发',
  'paddle-legacy-dev': '完整包 · Paddle venv',
};

export function nextOcrEnginePreference(current: OcrEnginePreference): OcrEnginePreference {
  if (current === 'auto') return 'rapid';
  if (current === 'rapid') return 'paddle';
  return 'auto';
}

export async function fetchOcrEngineStatus(): Promise<OcrEngineStatus> {
  return invoke<OcrEngineStatus>('get_ocr_engine_status');
}

export async function applyOcrEnginePreference(mode: OcrEnginePreference): Promise<OcrEngineStatus> {
  const status = await invoke<OcrEngineStatus>('set_ocr_engine_mode', { mode });
  localStorage.setItem(STORAGE_KEY, mode);
  return status;
}

export async function initOcrEnginePreferenceFromStorage(): Promise<OcrEngineStatus | null> {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'auto' || stored === 'rapid' || stored === 'paddle') {
    return applyOcrEnginePreference(stored);
  }
  return null;
}

export function formatActiveOcrLabel(activeLabel: string | null): string {
  if (!activeLabel) return '（尚未识别，下次 OCR 时启动）';
  return OCR_ACTIVE_LABELS[activeLabel] ?? activeLabel;
}
