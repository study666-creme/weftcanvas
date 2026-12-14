import { videoPosterMaxLength } from "@weftcanvas/contracts";
import { readImageHeaderDimensions } from "./image-dimensions";

export const coverImageTypes = ["image/jpeg", "image/png", "image/webp"];
export const coverFileLimitMB = 16;

// Bound the work before decoding. A renamed SVG (or other non-photo file)
// must not be treated as an uploadable image just because its extension says so.
export async function readCoverImage(file: File) {
  if (!file.size || file.size > coverFileLimitMB * 1024 * 1024)
    throw new Error("请选择非空且不超过 " + coverFileLimitMB + " MB 的图片");
  if (file.type && !coverImageTypes.includes(file.type))
    throw new Error("请选择 JPG、PNG 或 WebP 图片");
  const header = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const dimensions = readImageHeaderDimensions(header);
  // The shared header parser also understands GIF, which is not a cover format.
  if (!dimensions?.width || !dimensions.height || header[0] === 0x47)
    throw new Error("图片无法读取，请换一张 JPG、PNG 或 WebP 图片");
  if (
    dimensions.width * dimensions.height > 40_000_000 ||
    Math.max(dimensions.width, dimensions.height) > 16_384
  )
    throw new Error("图片尺寸过大，请缩小后再试");

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const result = coverJpeg(image, image.naturalWidth, image.naturalHeight);
    if (!result) throw new Error();
    return result;
  } catch {
    throw new Error("图片处理失败，请换一张清晰的 JPG、PNG 或 WebP 图片");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Fit, never crop: lettering and artwork may reach every edge. The wire format
// contains only the rendered pixels, not EXIF, a filename, or a local URL.
function coverJpeg(source: CanvasImageSource, width: number, height: number, edge = 1200) {
  if (!width || !height) return;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  for (let size = Math.min(edge, Math.max(width, height)); ; size = Math.round(size * 0.8)) {
    const scale = size / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = "#101119";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of edge <= 320 ? [0.78] : [0.91, 0.84, 0.76]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality);
      if (jpeg.startsWith("data:image/jpeg;base64,") && jpeg.length <= videoPosterMaxLength)
        return jpeg;
    }
    if (size <= 480) return;
  }
}

export function captureCoverFrame(video: HTMLVideoElement | null, edge?: number) {
  if (!video || video.readyState < 2 || video.seeking) return;
  try {
    return coverJpeg(video, video.videoWidth, video.videoHeight, edge);
  } catch {
    return;
  }
}
