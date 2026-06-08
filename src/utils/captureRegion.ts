import { invoke } from '@tauri-apps/api/core';

export type CaptureRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const KEY = 'bidkingcalc-capture-region';

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function isValid(r: unknown): r is CaptureRegion {
  if (!r || typeof r !== 'object') {
    return false;
  }
  const obj = r as Record<string, unknown>;
  return (
    typeof obj.x === 'number' &&
    typeof obj.y === 'number' &&
    typeof obj.width === 'number' &&
    typeof obj.height === 'number' &&
    Number.isFinite(obj.x) &&
    Number.isFinite(obj.y) &&
    Number.isFinite(obj.width) &&
    Number.isFinite(obj.height) &&
    obj.width > 0 &&
    obj.height > 0
  );
}

function normalize(r: CaptureRegion): CaptureRegion {
  return {
    x: clamp01(r.x),
    y: clamp01(r.y),
    width: clamp01(r.width),
    height: clamp01(r.height),
  };
}

/**
 * 保存截图范围。
 * 真正的持久化在 %LOCALAPPDATA%\bidkingcalc\capture-region.json，
 * localStorage 只作为同窗口快查缓存（避免每次截屏都跨 IPC 拉一遍）。
 */
export async function saveCaptureRegion(region: CaptureRegion): Promise<void> {
  const normalized = normalize(region);
  const json = JSON.stringify(normalized);
  console.info('[capture-region] save', normalized);
  try {
    localStorage.setItem(KEY, json);
  } catch (e) {
    console.warn('[capture-region] localStorage write failed', e);
  }
  try {
    await invoke('save_capture_region_to_disk', { regionJson: json });
  } catch (e) {
    console.error('[capture-region] disk save failed', e);
    throw e;
  }
}

/**
 * 读取截图范围。
 * 顺序：磁盘文件 → localStorage 兜底。任何一处读到合法值就返回；都没有就返回 null
 * 让上游（intelPipeline）走"不裁剪、整屏识别"分支。
 */
export async function loadCaptureRegion(): Promise<CaptureRegion | null> {
  try {
    const raw = await invoke<string | null>('load_capture_region_from_disk');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (isValid(parsed)) {
          const normalized = normalize(parsed);
          console.info('[capture-region] load from disk', normalized);
          // 顺手刷一下缓存，下次纯 localStorage 读也能命中。
          try {
            localStorage.setItem(KEY, JSON.stringify(normalized));
          } catch {
            /* 忽略缓存写失败 */
          }
          return normalized;
        }
        console.warn('[capture-region] disk file invalid, ignoring', { parsed });
      } catch (e) {
        console.warn('[capture-region] disk file JSON parse failed', e);
      }
    }
  } catch (e) {
    console.warn('[capture-region] disk read failed, fallback to localStorage', e);
  }

  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValid(parsed)) {
        const normalized = normalize(parsed);
        console.info('[capture-region] load from localStorage', normalized);
        return normalized;
      }
    }
  } catch (e) {
    console.warn('[capture-region] localStorage read failed', e);
  }

  console.info('[capture-region] no saved region; default = full screen (no crop)');
  return null;
}
