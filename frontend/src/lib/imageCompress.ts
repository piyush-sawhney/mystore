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
 * Downscale + re-encode a photo in the browser before upload. Keeps patchy-4G
 * uploads fast and stays on the merchant's device (no server image work).
 */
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
    const blob =
      (await toBlob(canvas, mimeType, quality)) ??
      (await toBlob(canvas, "image/jpeg", quality));
    if (!blob) throw new Error("Could not process that image");

    return { blob, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
