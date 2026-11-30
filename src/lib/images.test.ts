import { afterEach, expect, it, vi } from 'vitest';
import { fitSize, processImage } from './images';

it.each([
  ['wide photo', 2400, 1200, 1200, 4000, 1200, 600],
  ['long screenshot limited by width', 1600, 4800, 1200, 4000, 1200, 3600],
  ['very long screenshot limited by height', 1500, 7500, 1200, 4000, 800, 4000],
  ['small photo', 200, 300, 1200, 4000, 200, 300],
  ['exact limits', 1200, 4000, 1200, 4000, 1200, 4000],
  ['thumbnail', 800, 1600, 400, 400, 200, 400],
  ['extreme aspect ratio', 1, 100000, 400, 400, 1, 400],
  ['fractional result', 1501, 1000, 1200, 4000, 1200, 799],
  ['fractional source size', 200.7, 300.8, 1200, 4000, 200, 300],
])('fits a %s', (_, w, h, maxW, maxH, width, height) => {
  expect(fitSize(w, h, maxW, maxH)).toEqual({ width, height });
});

it.each([[0, 100, 400, 400], [100, -1, 400, 400], [100, 100, 0, 400], [100, 100, 400, -1]] as const)(
  'rejects invalid dimensions (%i, %i, %i, %i)',
  (w, h, maxW, maxH) => expect(() => fitSize(w, h, maxW, maxH)).toThrow('Image dimensions must be positive.'),
);

afterEach(() => vi.unstubAllGlobals());

it('rejects an oversized input before decoding', async () => {
  await expect(processImage(new Blob([new Uint8Array(25 * 1024 * 1024 + 1)], { type: 'image/jpeg' })))
    .rejects.toThrow('That photo is too large (max 25 MB).');
});

it('rejects a non-image file', async () => {
  await expect(processImage(new Blob(['text'], { type: 'text/plain' }))).rejects.toThrow('Please choose an image file.');
});

it('provides a readable error when decoding fails', async () => {
  const decode = vi.fn().mockRejectedValue(new Error('Decode failed'));
  vi.stubGlobal('createImageBitmap', decode);
  const file = new Blob(['invalid'], { type: 'image/heic' });
  await expect(processImage(file)).rejects.toThrow("Couldn't read this photo. Try a screenshot or a JPG.");
  expect(decode).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
});

it('encodes a resized JPEG and thumbnail, then closes the bitmap', async () => {
  const bitmap = { width: 1600, height: 4800, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  const full = new Blob(['full'], { type: 'image/jpeg' });
  const thumb = new Blob(['thumb'], { type: 'image/jpeg' });
  const canvases = [full, thumb].map(jpeg => ({
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() })),
    toBlob: vi.fn((callback: BlobCallback) => callback(jpeg)),
  }));
  const createElement = vi.fn().mockReturnValueOnce(canvases[0]).mockReturnValueOnce(canvases[1]);
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('document', { createElement });

  const source = new Blob(['source'], { type: 'image/png' });
  expect(await processImage(source)).toEqual({ full, thumb, width: 1200, height: 3600 });
  expect(decode).toHaveBeenCalledExactlyOnceWith(source, { imageOrientation: 'from-image' });
  expect(createElement.mock.calls).toEqual([['canvas'], ['canvas']]);
  for (const [canvas, width, height, quality] of [
    [canvases[0], 1200, 3600, 0.8], [canvases[1], 133, 400, 0.7],
  ] as const) {
    expect(canvas).toMatchObject({ width, height });
    expect(canvas.getContext).toHaveBeenCalledExactlyOnceWith('2d');
    const context = canvas.getContext.mock.results[0].value;
    expect(context.fillStyle).toBe('#fff');
    expect(context.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, width, height);
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0, width, height);
    expect(canvas.toBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'image/jpeg', quality);
  }
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(bitmap.close.mock.invocationCallOrder[0]).toBeGreaterThan(canvases[1].toBlob.mock.invocationCallOrder[0]);
});
