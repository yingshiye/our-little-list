import { client } from './account';
import { processImage } from './images';
import type { Photo, PhotoPaths } from './types';

const bucket = () => client().storage.from('photos');
const signingSeconds = 3600;
const refreshEarlyMs = 60_000;
const pageSize = 500;
const signedCache = new Map<string, { url: string; expiresAt: number }>();
const pendingUrls = new Map<string, Promise<string | undefined>>();
const pendingUploads = new Map<string, Promise<unknown>>();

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

export async function deletePhoto(photo: Photo) {
  const { data, error } = await client().from('photos').delete().eq('id', photo.id).select('id').single();
  if (error) throw error;
  if (!data) throw new Error('Could not delete this photo.');
  await deletePhotoFiles([photo.path_full, photo.path_thumb]);
}

export async function setMainPhoto(itemId: string, photoId: string) {
  const { error } = await client().from('items').update({ main_photo_id: photoId }).eq('id', itemId).select('id').single();
  if (error) throw error;
}

type UploadInput = { ownerId: string; itemId: string; file: Blob };

async function writePhoto({ ownerId, itemId, file }: UploadInput): Promise<Photo> {
  const { count, error: countError } = await client().from('photos').select('id', { count: 'exact', head: true }).eq('item_id', itemId);
  if (countError) throw countError;
  if (count === null) throw new Error('Could not check how many photos this item has.');
  if (count >= 10) throw new Error('Up to 10 photos per item.');

  const { full, thumb, width, height } = await processImage(file);
  const id = crypto.randomUUID();
  const base = `${ownerId}/${itemId}/${id}`;
  const path_full = `${base}-full.jpg`, path_thumb = `${base}-thumb.jpg`;
  const storage = bucket();
  const attemptedPaths: string[] = [];
  let insertMayHaveCommitted = false;
  let photo: Photo;
  try {
    for (const [path, image] of [[path_full, full], [path_thumb, thumb]] as const) {
      // A request can fail after reaching Storage. These fresh paths are safe to remove.
      attemptedPaths.push(path);
      const { error } = await storage.upload(path, image, { contentType: 'image/jpeg', upsert: false });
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
    photo = data as Photo;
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

  try {
    // Preserve a main photo set while this upload was in progress.
    const { error } = await client().from('items').update({ main_photo_id: photo.id }).eq('id', itemId).is('main_photo_id', null);
    if (error) throw error;
  } catch (error) {
    try {
      await deletePhoto(photo);
    } catch (cleanupError) {
      console.warn('Could not roll back the photo after setting the main photo failed.', cleanupError);
      throw new Error('Photo uploaded, but could not be set as main. Reload the item before retrying.');
    }
    throw error;
  }
  return photo;
}

export async function uploadPhoto(input: UploadInput): Promise<Photo> {
  const key = `our-little-list:photos:${input.itemId}`;
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(key, () => writePhoto(input));
  }

  // Serialize count and insert in browsers without Web Locks.
  const previous = pendingUploads.get(key);
  const upload = (previous ? previous.catch(() => {}) : Promise.resolve()).then(() => writePhoto(input));
  pendingUploads.set(key, upload);
  try {
    return await upload;
  } finally {
    if (pendingUploads.get(key) === upload) pendingUploads.delete(key);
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
