export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** Server presign limit for a media upload (200 KB = 204800 bytes). */
export const PRESIGN_MAX_BYTES = 200 * 1024;
/** Aim comfortably below the presign limit so every upload passes. */
export const COMPRESS_TARGET_BYTES = 190 * 1024;

export interface CompressImageOptions {
  /** Longest side in pixels. Item photos never need more than this. */
  maxDimension?: number;
  quality?: number;
  mimeType?: string;
  /** Hard size cap for the returned blob. */
  maxBytes?: number;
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
    if (blob.size > PRESIGN_MAX_BYTES) {
      throw new Error("This photo is too large. Please choose another photo.");
    }
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
export interface PwaIcons {
  icon192: Blob;
  icon512: Blob;
  iconMaskable512: Blob;
}

/**
 * Per-shop PWA install icons (192/512 + maskable), generated in the browser
 * at logo-upload time so the backend needs no image-processing library.
 * Normal icons contain the artwork on transparency; the maskable variant
 * sits at 80% on the app theme background (the safe zone).
 */
export async function compressPwaIcons(file: File): Promise<PwaIcons> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const render = async (
      size: number,
      scaleTo: number,
      background: string | null,
    ): Promise<Blob> => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not process that image");
      if (background) {
        context.fillStyle = background;
        context.fillRect(0, 0, size, size);
      }
      const scale = Math.min(scaleTo / image.width, scaleTo / image.height, 1);
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      const blob = await toBlob(canvas, "image/png", 1);
      if (!blob) throw new Error("Could not process that image");
      return blob;
    };
    const [icon192, icon512, iconMaskable512] = await Promise.all([
      render(192, 192, null),
      render(512, 512, null),
      render(512, Math.round(512 * 0.8), "#FAF8F5"),
    ]);
    return { icon192, icon512, iconMaskable512 };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressImage(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImage> {
  const {
    maxDimension = 1280,
    quality = 0.82,
    mimeType = "image/webp",
    maxBytes = COMPRESS_TARGET_BYTES,
  } = options;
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
    // down, then dimensions, until the blob is guaranteed to fit.
    const fits = (candidate: Blob | null): candidate is Blob =>
      Boolean(candidate && candidate.size <= maxBytes);
    let blob = await encode(canvas, quality);
    for (const q of [0.7, 0.58, 0.48, 0.4]) {
      if (fits(blob) || q >= quality) continue;
      blob = await encode(canvas, q);
    }
    if (!fits(blob)) {
      for (const smaller of [1024, 800, 640, 512, 400, 320, 240]) {
        if (fits(blob)) break;
        if (smaller >= Math.max(width, height)) continue;
        const scaleDown = smaller / Math.max(width, height);
        const smallCanvas = document.createElement("canvas");
        smallCanvas.width = Math.max(1, Math.round(width * scaleDown));
        smallCanvas.height = Math.max(1, Math.round(height * scaleDown));
        smallCanvas
          .getContext("2d")
          ?.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
        for (const q of [0.6, 0.5, 0.4]) {
          blob = await encode(smallCanvas, q);
          if (fits(blob)) break;
        }
      }
    }
    if (!blob) throw new Error("Could not process that image");
    if (!fits(blob)) {
      throw new Error("This photo is too large. Please choose another photo.");
    }

    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
