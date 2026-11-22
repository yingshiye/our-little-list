const maxBytes = 25 * 1024 * 1024;
const unreadable = "Couldn't read this photo. Try a screenshot or a JPG.";

export function fitSize(width: number, height: number, maxWidth: number, maxHeight: number) {
  if (![width, height, maxWidth, maxHeight].every(n => Number.isFinite(n) && n >= 1)) {
    throw new Error('Image dimensions must be positive.');
  }
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.min(Math.floor(Math.min(width, maxWidth)), Math.round(width * scale))),
    height: Math.max(1, Math.min(Math.floor(Math.min(height, maxHeight)), Math.round(height * scale))),
  };
}

function jpeg(bitmap: ImageBitmap, { width, height }: ReturnType<typeof fitSize>, quality: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(unreadable);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(unreadable)), 'image/jpeg', quality);
  });
}

export async function processImage(file: Blob) {
  if (file.size > maxBytes) throw new Error('That photo is too large (max 25 MB).');
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(unreadable);
  }
  try {
    const size = fitSize(bitmap.width, bitmap.height, 1200, 4000);
    const full = await jpeg(bitmap, size, 0.8);
    const thumb = await jpeg(bitmap, fitSize(bitmap.width, bitmap.height, 400, 400), 0.7);
    return { full, thumb, ...size };
  } finally {
    bitmap.close();
  }
}
