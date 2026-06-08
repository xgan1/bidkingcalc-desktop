import { invoke } from '@tauri-apps/api/core';
import { base64ToBlob, blobToBase64NoPrefix, cropBlobByRegion } from './ocr';
import { parseGameIntelDetailed, type IntelFormPatch } from './parse-game-intel';
import { publishIntelParseResult, type IntelPublishPayload } from './intelFormBridge';
import { loadCaptureRegion } from './captureRegion';

export type IntelPipelineResult = {
  ocrText: string;
  patch: IntelFormPatch;
  merged: IntelFormPatch;
  displayLabels: IntelPublishPayload['displayLabels'];
  screenshotBase64?: string;
};

export async function runIntelFromImageBlob(
  blob: Blob,
  mode: 'merge' | 'replace' = 'merge',
): Promise<IntelPipelineResult> {
  const ocrText = await invoke<string>('recognize_image_with_paddle', {
    base64Image: await blobToBase64NoPrefix(blob),
    model: 'paddle-mobile',
  });
  const parsed = parseGameIntelDetailed(ocrText);
  const published = await publishIntelParseResult(parsed, mode);
  return {
    ocrText,
    patch: parsed.patch,
    merged: published.patch,
    displayLabels: published.displayLabels,
  };
}

/** 截取主显示器并识别（Rust 截屏 + 本机 OCR）。 */
export async function captureScreenAndRecognize(): Promise<IntelPipelineResult> {
  console.info('[intel-pipeline] capture_screen invoke');
  const base64 = await invoke<string>('capture_screen');
  console.info('[intel-pipeline] capture_screen success', { base64Length: base64.length });
  let blob = base64ToBlob(base64);
  const region = await loadCaptureRegion();
  console.info('[intel-pipeline] capture region', { region });
  if (region) {
    blob = await cropBlobByRegion(blob, region);
    console.info('[intel-pipeline] crop applied');
  } else {
    console.info('[intel-pipeline] no region saved → using full screen');
  }
  const result = await runIntelFromImageBlob(blob, 'merge');
  console.info('[intel-pipeline] OCR done', { fields: Object.keys(result.patch).length });
  return { ...result, screenshotBase64: await blobToBase64NoPrefix(blob) };
}
