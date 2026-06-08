export function base64ToBlob(base64: string, mime = 'image/png'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function blobToBase64NoPrefix(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(arrayBuffer);
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function cropBlobByRegion(
  blob: Blob,
  region: { x: number; y: number; width: number; height: number },
): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const sx = Math.round(bitmap.width * region.x);
  const sy = Math.round(bitmap.height * region.y);
  const sw = Math.max(1, Math.round(bitmap.width * region.width));
  const sh = Math.max(1, Math.round(bitmap.height * region.height));
  console.info('[capture-crop] crop math', {
    bitmapWidth: bitmap.width,
    bitmapHeight: bitmap.height,
    region,
    sx,
    sy,
    sw,
    sh,
    devicePixelRatio: window.devicePixelRatio,
  });
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return blob;
  }
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((out) => resolve(out ?? blob), 'image/png');
  });
}
