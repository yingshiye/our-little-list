import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Photo } from './types';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  processImage: vi.fn(),
}));
vi.mock('./account', () => ({
  client: () => ({
    from: mocks.from,
    storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove, createSignedUrls: mocks.sign }) },
  }),
}));
vi.mock('./images', () => ({ processImage: mocks.processImage }));
import { deletePhoto, deletePhotoFiles, findPhotoPaths, setMainPhoto, signedUrls, uploadPhoto } from './photos';

function query(result: object) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    single: vi.fn().mockReturnThis(),
    then: (resolve: (value: object) => unknown) => Promise.resolve(result).then(resolve),
  };
  mocks.from.mockReturnValueOnce(builder);
  return builder;
}

const ownerId = 'c0b74692-7cd0-4095-aab5-d3052a040b91';
const itemId = '1bf6bc94-e4b4-4876-850b-c30b542cae60';
const photoId = '9441770f-c7b8-4cbe-89b3-d75ce8549843';
const fullPath = `${ownerId}/${itemId}/${photoId}-full.jpg`;
const thumbPath = fullPath.replace('-full.jpg', '-thumb.jpg');
const photo: Photo = { id: photoId, item_id: itemId, option_id: null, owner_id: ownerId, width: 1200, height: 2400, path_full: fullPath, path_thumb: thumbPath, created_at: '' };
const file = new Blob(['original'], { type: 'image/png' });
const full = new Blob(['full'], { type: 'image/jpeg' });
const thumb = new Blob(['thumb'], { type: 'image/jpeg' });
const input = { ownerId, itemId, file };
const denied = { message: 'Write denied' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(photoId);
  mocks.processImage.mockResolvedValue({ full, thumb, width: 1200, height: 2400 });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remove.mockImplementation(async (paths: string[]) => ({ data: paths, error: null }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('uploadPhoto', () => {
  it('uploads fresh JPEGs to the item and sets a main photo only if none is set', async () => {
    const count = query({ count: 0, error: null });
    const insert = query({ data: photo, error: null });
    const main = query({ error: null });
    await expect(uploadPhoto(input)).resolves.toEqual(photo);
    expect(count.eq).toHaveBeenCalledWith('item_id', itemId);
    const basePattern = `^${ownerId}/${itemId}/[0-9a-fA-F-]+`;
    expect(fullPath).toMatch(new RegExp(`${basePattern}-full[.]jpg$`));
    expect(thumbPath).toMatch(new RegExp(`${basePattern}-thumb[.]jpg$`));
    expect(mocks.upload.mock.calls).toEqual([
      [fullPath, full, { contentType: 'image/jpeg', upsert: false }],
      [thumbPath, thumb, { contentType: 'image/jpeg', upsert: false }],
    ]);
    expect(insert.insert).toHaveBeenCalledWith({
      id: photoId, owner_id: ownerId, item_id: itemId, option_id: null, path_full: fullPath, path_thumb: thumbPath, width: 1200, height: 2400,
    });
    expect(main.update).toHaveBeenCalledWith({ main_photo_id: photoId });
    expect(main.eq).toHaveBeenCalledWith('id', itemId);
    expect(main.is).toHaveBeenCalledWith('main_photo_id', null);
    expect(mocks.upload.mock.invocationCallOrder[1]).toBeLessThan(insert.insert.mock.invocationCallOrder[0]);
  });

  it('rejects the eleventh photo on the item without uploading', async () => {
    const count = query({ count: 10, error: null });
    await expect(uploadPhoto(input)).rejects.toThrow('Up to 10 photos per item.');
    expect(count.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(count.eq).toHaveBeenCalledExactlyOnceWith('item_id', itemId);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('serializes uploads to the same item when only one slot remains', async () => {
    query({ count: 9, error: null });
    query({ data: photo, error: null });
    query({ error: null });
    query({ count: 10, error: null });
    const results = await Promise.allSettled([uploadPhoto(input), uploadPhoto(input)]);
    expect(results).toEqual([{ status: 'fulfilled', value: photo }, { status: 'rejected', reason: new Error('Up to 10 photos per item.') }]);
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });

  it('cleans up the attempted path when the full upload fails', async () => {
    query({ count: 0, error: null });
    mocks.upload.mockResolvedValueOnce({ error: denied });
    await expect(uploadPhoto(input)).rejects.toEqual(denied);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath]);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it('cleans up the full and attempted thumbnail paths when thumbnail upload fails', async () => {
    query({ count: 0, error: null });
    mocks.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: denied });
    await expect(uploadPhoto(input)).rejects.toEqual(denied);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it('cleans up both files when the photo insert is rejected', async () => {
    query({ count: 0, error: null });
    query({ error: denied, status: 403 });
    await expect(uploadPhoto(input)).rejects.toEqual(denied);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });

  it('rolls back a possibly committed insert before cleaning up both files', async () => {
    query({ count: 0, error: null });
    query({ error: { message: 'Connection lost' }, status: 0 });
    const rollback = query({ error: null });
    await expect(uploadPhoto(input)).rejects.toEqual({ message: 'Connection lost' });
    expect(rollback.eq).toHaveBeenCalledWith('id', photoId);
    expect(rollback.delete.mock.invocationCallOrder[0]).toBeLessThan(mocks.remove.mock.invocationCallOrder[0]);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
  });

  it('rolls back the photo row and both files if setting the main photo fails', async () => {
    query({ count: 0, error: null });
    query({ data: photo, error: null });
    query({ error: denied });
    const rollback = query({ data: { id: photoId }, error: null });
    await expect(uploadPhoto(input)).rejects.toEqual(denied);
    expect(rollback.eq).toHaveBeenCalledWith('id', photoId);
    expect(rollback.delete.mock.invocationCallOrder[0]).toBeLessThan(mocks.remove.mock.invocationCallOrder[0]);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
  });

  it('makes no writes when image processing rejects the file', async () => {
    query({ count: 0, error: null });
    mocks.processImage.mockRejectedValueOnce(new Error('Bad image'));
    await expect(uploadPhoto(input)).rejects.toThrow('Bad image');
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });
});

describe('photo deletion and main photo', () => {
  it('deletes the record before the two files', async () => {
    const remove = query({ data: { id: photoId }, error: null });
    await deletePhoto(photo);
    expect(remove.eq).toHaveBeenCalledWith('id', photoId);
    expect(remove.delete.mock.invocationCallOrder[0]).toBeLessThan(mocks.remove.mock.invocationCallOrder[0]);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
  });

  it('leaves files in place when the record could not be deleted', async () => {
    query({ error: denied });
    await expect(deletePhoto(photo)).rejects.toEqual(denied);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('logs storage errors without rejecting a successful record deletion', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    query({ data: { id: photoId }, error: null });
    mocks.remove.mockRejectedValueOnce(new Error('Offline'));
    await expect(deletePhoto(photo)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('continues owned-file cleanup when another owner’s storage deletion fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.remove.mockResolvedValueOnce({ data: [], error: null });
    await deletePhotoFiles(['partner/item/photo-full.jpg', fullPath, thumbPath]);
    expect(mocks.remove.mock.calls).toEqual([[['partner/item/photo-full.jpg']], [[fullPath, thumbPath]]]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    [{ itemId }, 'item_id', itemId],
    [{ listId: 'activity' }, 'items.list_id', 'activity'],
  ] as const)('looks up both paths for the requested scope %j', async (scope, column, id) => {
    const find = query({ data: [photo], error: null });
    await expect(findPhotoPaths(scope)).resolves.toEqual([fullPath, thumbPath]);
    expect(find.eq).toHaveBeenCalledWith(column, id);
    if ('listId' in scope) expect(find.select).toHaveBeenCalledWith(expect.stringContaining('items!photos_item_id_fkey!inner(list_id)'));
  });

  it('updates only the requested item when setting its main photo', async () => {
    const main = query({ data: { id: itemId }, error: null });
    await setMainPhoto(itemId, photoId);
    expect(main.eq).toHaveBeenCalledWith('id', itemId);
    expect(main.update).toHaveBeenCalledWith({ main_photo_id: photoId });
  });
});

describe('signedUrls', () => {
  function sign() {
    mocks.sign.mockImplementation(async (paths: string[]) => ({
      data: paths.map(path => ({ path, signedUrl: `url:${path}:${Date.now()}`, error: null })), error: null,
    }));
  }

  it('batches unique paths, caches the URLs for an hour, and re-signs shortly before expiration', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    sign();
    const paths = ['cache/a-thumb.jpg', 'cache/b-thumb.jpg'];
    const first = await signedUrls([...paths, paths[0]]);
    expect(mocks.sign).toHaveBeenCalledExactlyOnceWith(paths, 3600);
    vi.setSystemTime(3_500_000);
    expect(await signedUrls(paths)).toEqual(first);
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    vi.setSystemTime(3_541_000);
    expect(await signedUrls(paths)).not.toEqual(first);
    expect(mocks.sign).toHaveBeenCalledTimes(2);
  });

  it('refreshes a failed URL and shares the retry across callers for the same path', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1);
    sign();
    const path = 'retry/a-thumb.jpg';
    const original = (await signedUrls([path])).get(path);
    vi.setSystemTime(2);
    const [retry, simultaneous] = await Promise.all([signedUrls([path], original), signedUrls([path], original)]);
    expect(retry.get(path)).not.toBe(original);
    expect(simultaneous).toEqual(retry);
    expect(mocks.sign).toHaveBeenCalledTimes(2);
  });

  it('omits a missing object and still returns successful URLs from the batch', async () => {
    const existing = 'partial/exists-thumb.jpg', missing = 'partial/missing-thumb.jpg';
    mocks.sign.mockResolvedValue({ data: [{ path: missing, signedUrl: null, error: 'Not found' }, { path: existing, signedUrl: 'valid', error: null }], error: null });
    expect(await signedUrls([existing, missing])).toEqual(new Map([[existing, 'valid']]));
  });
});
