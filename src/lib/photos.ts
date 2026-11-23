import { client } from './account';
import { processImage } from './images';
import type { Photo, PhotoPaths } from './types';

const bucket = () => client().storage.from('photos');
const signingSeconds = 3600;
const refreshEarlyMs = 60_000;
const pageSize = 500;
const signedCache = new Map<string, { url: string; expiresAt: number }>();
const pendingUrls = new Map<string, Promise<string | undefined>>();
const pendingWrites = new Map<string, Promise<unknown>>();

export async function loadPhotos(): Promise<Photo[]> {
  const photos: Photo[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client().from('photos').select('*').order('created_at').order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    photos.push(...data as Photo[]);
    if (data.length < pageSize) return photos;
  }
}

export async function findPhotoPaths(scope: { itemId: string } | { listId: string }) {
  const paths: string[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const table = client().from('photos');
    const query = 'itemId' in scope
      ? table.select('path_full, path_thumb').eq('item_id', scope.itemId)
      : table.select('path_full, path_thumb, items!photos_item_id_fkey!inner(list_id)').eq('items.list_id', scope.listId);
    const { data, error } = await query.order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const photo of data as PhotoPaths[]) paths.push(photo.path_full, photo.path_thumb);
    if (data.length < pageSize) return paths;
  }
}

export async function deletePhotoFiles(paths: string[]) {
  const byOwner = new Map<string, string[]>();
  for (const path of new Set(paths)) {
    signedCache.delete(path);
    const owner = path.split('/', 1)[0];
    const group = byOwner.get(owner) ?? [];
    group.push(path);
    byOwner.set(owner, group);
  }
  // A failure for another owner's paths must not prevent cleanup of owned files.
  for (const group of byOwner.values()) {
    for (let start = 0; start < group.length; start += pageSize) {
      const batch = group.slice(start, start + pageSize);
      try {
        const { data, error } = await bucket().remove(batch);
        if (error) throw error;
        if (data.length < batch.length) console.warn('Some photo files could not be removed.', { requested: batch.length, removed: data.length });
      } catch (error) {
        console.warn('Could not remove photo files.', error);
      }
    }
  }
}

function deletePhotoRecord(id: string) {
  return client().from('photos').delete().eq('id', id).select('id').single();
}

async function discardPhoto(photo: Photo) {
  const { data, error } = await deletePhotoRecord(photo.id);
  if (error) throw error;
  if (!data) throw new Error('Could not delete this photo.');
  await deletePhotoFiles([photo.path_full, photo.path_thumb]);
}

export async function deletePhoto(photo: Photo) {
  await withPhotoLock(photo.item_id, () => discardPhoto(photo));
}

type UploadInput = { ownerId: string; itemId: string; file: Blob };
const onePhoto = 'One photo per item.';
const uploadOptions = { contentType: 'image/jpeg', upsert: false };

async function writePhoto({ ownerId, itemId, file }: UploadInput): Promise<Photo> {
  const { full, thumb, width, height } = await processImage(file);
  const id = crypto.randomUUID();
  const base = `${ownerId}/${itemId}/${id}`;
  const path_full = `${base}-full.jpg`, path_thumb = `${base}-thumb.jpg`;
  const storage = bucket();
  const attemptedPaths: string[] = [];
  let insertMayHaveCommitted = false;
  try {
    for (const [path, image] of [[path_full, full], [path_thumb, thumb]] as const) {
      // A request can fail after reaching Storage. These fresh paths are safe to remove.
      attemptedPaths.push(path);
      const { error } = await storage.upload(path, image, uploadOptions);
      if (error) throw error;
    }
    insertMayHaveCommitted = true;
    const { data, error, status } = await client().from('photos').insert({
      id, item_id: itemId, option_id: null, owner_id: ownerId, path_full, path_thumb, width, height,
    }).select().single();
    if (error) {
      insertMayHaveCommitted = status === 0 || status >= 500;
      throw error;
    }
    return data as Photo;
  } catch (error) {
    if (insertMayHaveCommitted) {
      // A lost response can hide a successful insert. Remove the row before its files.
      try {
        const { error: cleanupError } = await client().from('photos').delete().eq('id', id);
        if (cleanupError) throw cleanupError;
      } catch (cleanupError) {
        console.warn('Could not confirm rollback of the photo record.', cleanupError);
        throw new Error('Could not confirm the photo upload. Reload the item before retrying.');
      }
    }
    await deletePhotoFiles(attemptedPaths);
    throw error;
  }
}

async function changeMainPhoto(itemId: string, next: string | null, previous: string | null) {
  const update = client().from('items').update({ main_photo_id: next }).eq('id', itemId);
  const match = previous === null ? update.is('main_photo_id', null) : update.eq('main_photo_id', previous);
  const { error } = await match.select('id').single();
  if (error) throw error;
}

async function finishPhoto(photo: Photo, finish: () => Promise<void>) {
  try {
    await finish();
  } catch (error) {
    try {
      await discardPhoto(photo);
    } catch (cleanupError) {
      console.warn('Could not roll back the new photo.', cleanupError);
      throw new Error('Could not confirm rollback of the new photo. Reload the item before retrying.');
    }
    throw error;
  }
  return photo;
}

export function uploadPhoto(input: UploadInput): Promise<Photo> {
  return withPhotoLock(input.itemId, async () => {
    const { count, error } = await client().from('photos').select('id', { count: 'exact', head: true }).eq('item_id', input.itemId);
    if (error) throw error;
    if (count === null) throw new Error('Could not check how many photos this item has.');
    if (count >= 1) throw new Error(onePhoto);

    const photo = await writePhoto(input);
    return finishPhoto(photo, () => changeMainPhoto(input.itemId, photo.id, null));
  });
}

export function replacePhoto(input: UploadInput & { old: Photo }): Promise<Photo> {
  const { itemId, old } = input;
  return withPhotoLock(itemId, async () => {
    const { data: photos, error: photosError } = await client().from('photos').select('id').eq('item_id', itemId).limit(2);
    if (photosError) throw photosError;
    if (photos.length > 1) throw new Error(onePhoto);
    if (photos[0]?.id !== old.id) throw new Error('This photo has changed. Reload the item before retrying.');

    const { data: item, error: itemError } = await client().from('items').select('main_photo_id').eq('id', itemId).single();
    if (itemError) throw itemError;
    const photo = await writePhoto(input);
    return finishPhoto(photo, () => switchPhoto(photo, old, item.main_photo_id));
  });
}

async function switchPhoto(photo: Photo, old: Photo, previousMain: string | null) {
  const { item_id: itemId } = photo;
  const storage = bucket();
  // Keep both originals available if storage removes only part of the batch or the row deletion fails.
  const paths = [old.path_full, old.path_thumb];
  const backups = await Promise.all(paths.map(async path => {
    const { data, error } = await storage.download(path);
    if (error) throw error;
    return { path, image: data };
  }));

  let removalAttempted = false;
  let rowMayHaveBeenDeleted = false;
  try {
    await changeMainPhoto(itemId, photo.id, previousMain);
    removalAttempted = true;
    const { data, error } = await storage.remove(paths);
    if (error) throw error;
    if (data.length !== paths.length) throw new Error('Could not remove both files for the previous photo.');

    rowMayHaveBeenDeleted = true;
    const { data: deleted, error: deleteError, status } = await deletePhotoRecord(old.id);
    if (deleteError) {
      rowMayHaveBeenDeleted = status === 0 || status >= 500;
      throw deleteError;
    }
    if (!deleted) throw new Error('Could not delete this photo.');
    for (const path of paths) signedCache.delete(path);
  } catch (error) {
    try {
      if (removalAttempted) {
        const restorations = await Promise.allSettled(backups.map(async ({ path, image }) => {
          const { error } = await storage.upload(path, image, uploadOptions);
          // A duplicate means the original survived the removal.
          if (error && error.status !== 409 && error.statusCode !== '409' && error.statusCode !== 'Duplicate') throw error;
        }));
        for (const result of restorations) if (result.status === 'rejected') throw result.reason;
      }
      if (rowMayHaveBeenDeleted) {
        const { error } = await client().from('photos').upsert(old, { ignoreDuplicates: true });
        if (error) throw error;
      }
      // Match the new ID so a rejected or uncommitted main-photo update is harmless.
      const { error } = await client().from('items').update({ main_photo_id: previousMain }).eq('id', itemId).eq('main_photo_id', photo.id);
      if (error) throw error;
    } catch (cleanupError) {
      console.warn('Could not restore the previous photo.', cleanupError);
      throw new Error('Could not confirm restoration of the previous photo. Reload the item before retrying.');
    }
    throw error;
  }
}

async function withPhotoLock<T>(itemId: string, write: () => Promise<T>): Promise<T> {
  const key = `our-little-list:photos:${itemId}`;
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(key, write);
  }

  // Serialize item photo writes in browsers without Web Locks.
  const previous = pendingWrites.get(key);
  const pending = (previous ? previous.catch(() => {}) : Promise.resolve()).then(write);
  pendingWrites.set(key, pending);
  try {
    return await pending;
  } finally {
    if (pendingWrites.get(key) === pending) pendingWrites.delete(key);
  }
}

export async function signedUrls(paths: string[], failedUrl?: string): Promise<Map<string, string>> {
  const unique = [...new Set(paths)];
  const now = Date.now();
  for (const path of unique) {
    const cached = signedCache.get(path);
    if (cached && (cached.url === failedUrl || cached.expiresAt - now <= refreshEarlyMs)) signedCache.delete(path);
  }

  const missing = unique.filter(path => !signedCache.has(path) && !pendingUrls.has(path));
  if (missing.length) {
    const batch = Promise.resolve().then(async () => {
      const { data, error } = await bucket().createSignedUrls(missing, signingSeconds);
      if (error) throw error;
      const urls = new Map<string, string>();
      for (const row of data) {
        if (row.path && row.signedUrl && !row.error) {
          urls.set(row.path, row.signedUrl);
          signedCache.set(row.path, { url: row.signedUrl, expiresAt: now + signingSeconds * 1000 });
        }
      }
      return urls;
    });
    for (const path of missing) {
      pendingUrls.set(path, batch.then(urls => urls.get(path)).finally(() => pendingUrls.delete(path)));
    }
  }

  const resolved = await Promise.all(unique.map(async path => [path, signedCache.get(path)?.url ?? await pendingUrls.get(path)] as const));
  const urls = new Map<string, string>();
  for (const [path, url] of resolved) if (url) urls.set(path, url);
  return urls;
}
