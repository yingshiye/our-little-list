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
