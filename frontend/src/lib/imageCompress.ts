export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

export interface CompressImageOptions {
  /** Longest side in pixels. Item photos never need more than this. */
  maxDimension?: number;
  quality?: number;
  mimeType?: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read that image"));
    image.src = src;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * 600x600 centre-cropped JPEG for WhatsApp link previews (og:image). WhatsApp
 * ignores WebP thumbnails on some clients and drops images above ~300 KB, so
 * step the JPEG quality down until it fits in 50 KB.
 */
export async function compressOgThumb(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const size = 600;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not process that image");
    // JPEG has no alpha: paint white first so transparent PNGs stay clean.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    const scale = Math.max(size / image.width, size / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);

    let quality = 0.82;
    let blob = await toBlob(canvas, "image/jpeg", quality);
    while (blob && blob.size > 50 * 1024 && quality > 0.3) {
      quality -= 0.08;
      blob = await toBlob(canvas, "image/jpeg", quality);
    }
    if (!blob) throw new Error("Could not process that image");
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
export async function compressImage(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImage> {
  const { maxDimension = 1280, quality = 0.82, mimeType = "image/webp" } = options;
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not process that image");
    context.drawImage(image, 0, 0, width, height);

    // Safari may not encode WebP; fall back to JPEG rather than failing.
    const encode = async (canvasToEncode: HTMLCanvasElement, q: number) =>
      (await toBlob(canvasToEncode, mimeType, q)) ??
      (await toBlob(canvasToEncode, "image/jpeg", q));

    // The presign endpoint caps uploads at 200 KB, but a full-resolution
    // camera photo at 1280px/q0.82 is routinely 250-500 KB. Step quality
    // down - then dimensions - until the blob fits, mirroring compressOgThumb.
    const MAX_BYTES = 190 * 1024;
    let blob = await encode(canvas, quality);
    for (const q of [0.7, 0.58, 0.48, 0.4]) {
      if (!blob || blob.size <= MAX_BYTES || q >= quality) continue;
      blob = await encode(canvas, q);
    }
    if (blob && blob.size > MAX_BYTES) {
      for (const smaller of [1024, 800, 640]) {
        if (smaller >= Math.max(width, height)) continue;
        const scaleDown = smaller / Math.max(width, height);
        const smallCanvas = document.createElement("canvas");
        smallCanvas.width = Math.max(1, Math.round(width * scaleDown));
        smallCanvas.height = Math.max(1, Math.round(height * scaleDown));
        smallCanvas.getContext("2d")?.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
        blob = await encode(smallCanvas, 0.6);
        if (blob && blob.size <= MAX_BYTES) break;
      }
    }
    if (!blob) throw new Error("Could not process that image");

    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
