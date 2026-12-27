export interface CompressedWebpResult {
  dataUrl: string;
  thumbDataUrl: string;
  bytes: number;
  thumbBytes: number;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('تعذر قراءة ملف الصورة'));
    };
    img.src = url;
  });
}

function renderCanvasWebp(img: HTMLImageElement, size: number, quality: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر تهيئة محرك ضغط الصور');

  // Fill clean white background and draw image centered (cover crop) — strips all EXIF automatically
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const drawW = img.naturalWidth * scale;
  const drawH = img.naturalHeight * scale;
  const offsetX = (size - drawW) / 2;
  const offsetY = (size - drawH) / 2;

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  return canvas.toDataURL('image/webp', quality);
}

function estimateBytes(dataUrl: string): number {
  const base64 = dataUrl.split(',')[1] || '';
  return Math.ceil((base64.length * 3) / 4);
}

export async function compressImageToWebp(file: File): Promise<CompressedWebpResult> {
  const img = await loadImageElement(file);

  // Compressed low-quality WebP (512x512 @ 0.45 quality, capped <= 65KB for fast Yemen mobile loading)
  let quality = 0.45;
  let dataUrl = renderCanvasWebp(img, 512, quality);
  let bytes = estimateBytes(dataUrl);

  while (bytes > 65 * 1024 && quality > 0.22) {
    quality -= 0.06;
    dataUrl = renderCanvasWebp(img, 512, quality);
    bytes = estimateBytes(dataUrl);
  }

  // Thumbnail 180x180 low-quality WebP <= 22KB
  let thumbQ = 0.38;
  let thumbDataUrl = renderCanvasWebp(img, 180, thumbQ);
  let thumbBytes = estimateBytes(thumbDataUrl);
  while (thumbBytes > 22 * 1024 && thumbQ > 0.2) {
    thumbQ -= 0.05;
    thumbDataUrl = renderCanvasWebp(img, 180, thumbQ);
    thumbBytes = estimateBytes(thumbDataUrl);
  }

  return { dataUrl, thumbDataUrl, bytes, thumbBytes };
}
