import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Photo } from './types';

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  processImage: vi.fn(),
}));
vi.mock('./account', () => ({
  client: () => ({
    from: mocks.from,
    storage: { from: () => ({ upload: mocks.upload, download: mocks.download, remove: mocks.remove, createSignedUrls: mocks.sign }) },
  }),
}));
vi.mock('./images', () => ({ processImage: mocks.processImage }));
import { clearSignedPhotoUrls, deletePhoto, deletePhotoFiles, findPhotoPaths, replacePhoto, signedUrls, uploadPhoto } from './photos';

function query(result: object) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    upsert: vi.fn().mockReturnThis(),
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
  vi.unstubAllGlobals();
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

  it('rejects a second photo on the item without uploading', async () => {
    const count = query({ count: 1, error: null });
    await expect(uploadPhoto(input)).rejects.toThrow('One photo per item.');
    expect(count.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(count.eq).toHaveBeenCalledExactlyOnceWith('item_id', itemId);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('serializes uploads to the same item when only one slot remains', async () => {
    query({ count: 0, error: null });
    query({ data: photo, error: null });
    query({ error: null });
    query({ count: 1, error: null });
    const results = await Promise.allSettled([uploadPhoto(input), uploadPhoto(input)]);
    expect(results).toEqual([{ status: 'fulfilled', value: photo }, { status: 'rejected', reason: new Error('One photo per item.') }]);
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

  it('cleans up both attempted paths before retrying an upload interrupted by a lost connection', async () => {
    query({ count: 0, error: null });
    mocks.upload.mockResolvedValueOnce({ error: null }).mockRejectedValueOnce(new Error('Offline'));
    mocks.remove.mockRejectedValueOnce(new Error('Offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(uploadPhoto(input)).rejects.toThrow('Offline');
    expect(warn).toHaveBeenCalledOnce();

    query({ count: 0, error: null });
    query({ data: photo, error: null });
    query({ error: null });
    await expect(uploadPhoto(input)).resolves.toEqual(photo);
    expect(mocks.remove.mock.calls).toEqual([[[fullPath, thumbPath]], [[fullPath, thumbPath]]]);
    expect(mocks.remove.mock.invocationCallOrder[1]).toBeLessThan(mocks.upload.mock.invocationCallOrder[2]);
    expect(mocks.processImage.mock.calls).toEqual([[file], [file]]);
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

describe('replacePhoto', () => {
  const oldId = '86299346-4f1f-4079-a784-346ce6401085';
  const old = { ...photo, id: oldId, path_full: fullPath.replace(photoId, oldId), path_thumb: thumbPath.replace(photoId, oldId) };
  const oldPaths = [old.path_full, old.path_thumb];
  const replace = () => replacePhoto({ ...input, old });

  function existingPhoto(main: string | null = oldId) {
    query({ data: [{ id: oldId }], error: null });
    query({ data: { main_photo_id: main }, error: null });
    mocks.download.mockResolvedValueOnce({ data: full, error: null }).mockResolvedValueOnce({ data: thumb, error: null });
  }

  it('sets the uploaded replacement as main before removing the old files and row', async () => {
    existingPhoto();
    const insert = query({ data: photo, error: null });
    const main = query({ data: { id: itemId }, error: null });
    const remove = query({ data: { id: oldId }, error: null });
    await expect(replace()).resolves.toEqual(photo);
    expect(main.update).toHaveBeenCalledExactlyOnceWith({ main_photo_id: photoId });
    expect(main.eq).toHaveBeenCalledWith('id', itemId);
    expect(main.eq).toHaveBeenCalledWith('main_photo_id', oldId);
    expect(remove.eq).toHaveBeenCalledExactlyOnceWith('id', oldId);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(oldPaths);
    const completedInOrder = [
      ...mocks.upload.mock.invocationCallOrder,
      insert.insert.mock.invocationCallOrder[0],
      main.update.mock.invocationCallOrder[0],
      mocks.remove.mock.invocationCallOrder[0],
      remove.delete.mock.invocationCallOrder[0],
    ];
    expect(completedInOrder).toEqual([...completedInOrder].sort((a, b) => a - b));
  });

  it('leaves the previous photo untouched when the new thumbnail upload fails', async () => {
    existingPhoto();
    mocks.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: denied });
    await expect(replace()).rejects.toEqual(denied);
    expect(mocks.from.mock.calls).toEqual([['photos'], ['items']]);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
  });

  it('keeps the old photo through a failed new upload and succeeds on retry', async () => {
    query({ data: [{ id: oldId }], error: null });
    query({ data: { main_photo_id: oldId }, error: null });
    mocks.upload.mockResolvedValueOnce({ error: null }).mockRejectedValueOnce(new Error('Offline'));
    await expect(replace()).rejects.toThrow('Offline');
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
    expect(mocks.download).not.toHaveBeenCalled();

    existingPhoto();
    query({ data: photo, error: null });
    query({ data: { id: itemId }, error: null });
    query({ data: { id: oldId }, error: null });
    await expect(replace()).resolves.toEqual(photo);
    expect(mocks.remove.mock.calls).toEqual([[[fullPath, thumbPath]], [oldPaths]]);
    expect(mocks.processImage.mock.calls).toEqual([[file], [file]]);
  });

  it('discards the new row and files when setting the replacement as main fails', async () => {
    existingPhoto(null);
    query({ data: photo, error: null });
    const main = query({ error: denied });
    const restore = query({ error: null });
    const discard = query({ data: { id: photoId }, error: null });
    await expect(replace()).rejects.toEqual(denied);
    expect(main.is).toHaveBeenCalledWith('main_photo_id', null);
    expect(restore.update).toHaveBeenCalledExactlyOnceWith({ main_photo_id: null });
    expect(restore.eq).toHaveBeenCalledWith('main_photo_id', photoId);
    expect(discard.eq).toHaveBeenCalledExactlyOnceWith('id', photoId);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith([fullPath, thumbPath]);
  });

  it('restores the old photo if storage removes only one of its files', async () => {
    existingPhoto();
    query({ data: photo, error: null });
    query({ data: { id: itemId }, error: null });
    const restore = query({ error: null });
    const discard = query({ data: { id: photoId }, error: null });
    mocks.remove.mockResolvedValueOnce({ data: [old.path_full], error: null });
    await expect(replace()).rejects.toThrow('Could not remove both files for the previous photo.');
    expect(mocks.upload.mock.calls.slice(2)).toEqual([
      [old.path_full, full, { contentType: 'image/jpeg', upsert: false }],
      [old.path_thumb, thumb, { contentType: 'image/jpeg', upsert: false }],
    ]);
    expect(restore.update).toHaveBeenCalledExactlyOnceWith({ main_photo_id: oldId });
    expect(discard.eq).toHaveBeenCalledExactlyOnceWith('id', photoId);
    expect(mocks.remove.mock.calls).toEqual([[oldPaths], [[fullPath, thumbPath]]]);
  });

  it('restores the old files, row and main ID if the old row deletion response is lost', async () => {
    existingPhoto();
    query({ data: photo, error: null });
    query({ data: { id: itemId }, error: null });
    const offline = { message: 'Connection lost' };
    const remove = query({ error: offline, status: 0 });
    const restoreRow = query({ error: null });
    const restoreMain = query({ error: null });
    const discard = query({ data: { id: photoId }, error: null });
    await expect(replace()).rejects.toEqual(offline);
    expect(remove.eq).toHaveBeenCalledExactlyOnceWith('id', oldId);
    expect(mocks.upload.mock.calls.slice(2).map(([path]) => path)).toEqual(oldPaths);
    expect(restoreRow.upsert).toHaveBeenCalledExactlyOnceWith(old, { ignoreDuplicates: true });
    expect(restoreMain.update).toHaveBeenCalledExactlyOnceWith({ main_photo_id: oldId });
    expect(discard.eq).toHaveBeenCalledExactlyOnceWith('id', photoId);
    expect(mocks.remove.mock.calls).toEqual([[oldPaths], [[fullPath, thumbPath]]]);
  });

  it('finishes restoring the original on reconnect before discarding the replacement', async () => {
    const browser = new EventTarget();
    vi.stubGlobal('window', browser);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    existingPhoto();
    query({ data: photo, error: null });
    query({ data: { id: itemId }, error: null });
    const restore = query({ error: null });
    const discard = query({ error: null });
    const offline = new Error('Offline');
    mocks.remove.mockRejectedValueOnce(offline);
    mocks.upload
      .mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: null })
      .mockRejectedValueOnce(offline)
      .mockRejectedValueOnce(offline);

    await expect(replace()).rejects.toThrow('Offline');
    expect(restore.update).not.toHaveBeenCalled();
    expect(discard.delete).not.toHaveBeenCalled();

    browser.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(2));
    expect(mocks.upload.mock.calls.slice(-2).map(([path]) => path)).toEqual(oldPaths);
    expect(restore.update).toHaveBeenCalledExactlyOnceWith({ main_photo_id: oldId });
    expect(discard.eq).toHaveBeenCalledExactlyOnceWith('id', photoId);
    expect(mocks.remove).toHaveBeenLastCalledWith([fullPath, thumbPath]);
  });

  it('rejects replacement when the item still has several legacy photos', async () => {
    query({ data: [{ id: oldId }, { id: 'legacy' }], error: null });
    await expect(replace()).rejects.toThrow('One photo per item.');
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('rejects a second replacement using a stale old photo after the lock is released', async () => {
    existingPhoto();
    query({ data: photo, error: null });
    query({ data: { id: itemId }, error: null });
    query({ data: { id: oldId }, error: null });
    query({ data: [{ id: photoId }], error: null });
    const results = await Promise.allSettled([replace(), replace()]);
    expect(results[0]).toEqual({ status: 'fulfilled', value: photo });
    expect(results[1]).toEqual({ status: 'rejected', reason: new Error('This photo has changed. Reload the item before retrying.') });
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });
});

describe('photo deletion', () => {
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

  it('starts a fresh signing request on retry and keeps the newer result if the old one arrives late', async () => {
    const path = 'slow/attempt-thumb.jpg';
    let finish!: (result: unknown) => void;
    mocks.sign.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ data: [{ path, signedUrl: 'fresh' }], error: null });
    const first = signedUrls([path]);
    const second = signedUrls([path], undefined, true);
    await expect(second).resolves.toEqual(new Map([[path, 'fresh']]));
    finish({ data: [{ path, signedUrl: 'stale' }], error: null });
    await first;
    await expect(signedUrls([path])).resolves.toEqual(new Map([[path, 'fresh']]));
    expect(mocks.sign).toHaveBeenCalledTimes(2);
  });

  it('discards cached and in-flight signing results when the account scope is cleared', async () => {
    const cached = 'old-space/cached-thumb.jpg';
    const pending = 'old-space/pending-thumb.jpg';
    let finish!: (result: unknown) => void;
    mocks.sign.mockResolvedValueOnce({ data: [{ path: cached, signedUrl: 'old-cached' }], error: null })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ data: [], error: null });

    await signedUrls([cached]);
    const oldRequest = signedUrls([pending]);
    await Promise.resolve();
    clearSignedPhotoUrls();
    finish({ data: [{ path: pending, signedUrl: 'old-pending' }], error: null });
    await oldRequest;

    await expect(signedUrls([cached, pending])).resolves.toEqual(new Map());
    expect(mocks.sign).toHaveBeenLastCalledWith([cached, pending], 3600);
  });

  it('omits a missing object and still returns successful URLs from the batch', async () => {
    const existing = 'partial/exists-thumb.jpg', missing = 'partial/missing-thumb.jpg';
    mocks.sign.mockResolvedValue({ data: [{ path: missing, signedUrl: null, error: 'Not found' }, { path: existing, signedUrl: 'valid', error: null }], error: null });
    expect(await signedUrls([existing, missing])).toEqual(new Map([[existing, 'valid']]));
  });
});
