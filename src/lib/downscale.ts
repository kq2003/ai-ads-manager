// Browser-side: images larger than 2048 px are downscaled before upload, so a phone photo fits the
// 4 MB limit (Technical Design section 4, R4 #1). SVGs and fonts are sent as they are.

const MAX_SIDE = 2048;

export async function downscaleImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Keep photos as JPEG: a 2048 px photo re-encoded as PNG is often bigger than the original.
  const asPng = file.type === "image/png";
  const type = asPng ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, asPng ? undefined : 0.9));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + (asPng ? ".png" : ".jpg"), { type });
}
