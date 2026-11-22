import { useEffect, useRef, useState } from 'react';
import { signedUrls } from '../lib/photos';
import type { Item, Photo } from '../lib/types';
import { ConfirmDelete } from './ShoppingForms';
import { WritingControl } from './MotionFeedback';

const emptyUrls: ReadonlyMap<string, string> = new Map();

export function usePhotoUrls(paths: string[]) {
  const request = JSON.stringify(paths);
  const [result, setResult] = useState<{ request: string; urls: ReadonlyMap<string, string> }>();
  useEffect(() => {
    let active = true;
    void signedUrls(JSON.parse(request) as string[]).then(urls => {
      if (active) setResult({ request, urls });
    }).catch(() => {
      if (active) setResult({ request, urls: emptyUrls });
    });
    return () => { active = false; };
  }, [request]);
  return { urls: result?.urls ?? emptyUrls, loading: result?.request !== request };
}

export function PhotoImage({ path, url, name, width, height }: {
  path?: string; url?: string; name: string; width: number; height: number;
}) {
  const [replacement, setReplacement] = useState<string>();
  const [loadedSource, setLoadedSource] = useState<string>();
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const retried = useRef(false);
  const source = replacement ?? url;
  const loaded = source && loadedSource === source;
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth > 0) setLoadedSource(source);
  }, [source]);

  function reload() {
    setFailed(true);
    if (!path || !source || retried.current) return;
    retried.current = true;
    void signedUrls([path], source).then(urls => {
      const renewed = urls.get(path);
      if (renewed) {
        setReplacement(renewed);
        setFailed(false);
      }
    }).catch(() => {});
  }
  const placeholder = <span className="photo-placeholder" aria-hidden="true" style={{ width, aspectRatio: `${width} / ${height}` }}>▧</span>;
  if (!source || failed) return placeholder;
  return <span className="photo-frame" data-loaded={loaded ? true : undefined}>
    {placeholder}
    <img key={replacement ? 'retry' : 'initial'} ref={image} src={source} alt={name} width={width} height={height}
      loading="lazy" onLoad={() => setLoadedSource(source)} onError={reload} />
  </span>;
}

function PhotoViewer({ itemName, photo, onClose }: { itemName: string; photo: Photo; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { urls, loading } = usePhotoUrls([photo.path_full]);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  const url = urls.get(photo.path_full);
  return <dialog ref={dialog} className="photo-viewer" aria-label={`Photo of ${itemName}`} onClose={onClose}>
    <form method="dialog"><button autoFocus>Close photo</button></form>
    {loading ? <p role="status">Loading photo…</p> : url
      ? <PhotoImage key={url} path={photo.path_full} url={url} name={itemName} width={photo.width} height={photo.height} />
      : <p>Photo unavailable.</p>}
  </dialog>;
}

export type PhotoActions = {
  busy: boolean;
  uploading: boolean;
  add: (files: File[]) => void;
  remove: (photo: Photo) => void;
  makeMain: (id: string) => void;
};

export function PhotoGallery({ item, photos, urls, actions }: {
  item: Item; photos: Photo[]; urls: ReadonlyMap<string, string>; actions?: PhotoActions;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [viewedId, setViewedId] = useState<string>();
  const viewed = photos.find(photo => photo.id === viewedId);
  return <div className="photo-gallery">
    {actions && <div className="photo-picker">
      <input ref={input} hidden type="file" accept="image/*" multiple disabled={actions.busy} onChange={e => {
        const files = Array.from(e.currentTarget.files ?? []);
        e.currentTarget.value = '';
        if (files.length) actions.add(files);
      }} />
      <WritingControl busy={actions.uploading}><button type="button" disabled={actions.busy} onClick={() => input.current?.click()}>Add photo</button></WritingControl>
    </div>}
    {photos.length > 0 && <ul className="photo-grid">
      {photos.map((photo, index) => {
        const url = urls.get(photo.path_thumb);
        return <li key={photo.id}>
          <button className="photo-zoom" type="button" aria-label={`View photo ${index + 1} of ${item.name}`} onClick={() => setViewedId(photo.id)}>
            <PhotoImage key={url} path={photo.path_thumb} url={url} name={item.name} width={112} height={112} />
          </button>
          {photo.id === item.main_photo_id && <span className="tag">Main photo</span>}
          {actions && <div className="actions">
            <button type="button" disabled={actions.busy || photo.id === item.main_photo_id} onClick={() => actions.makeMain(photo.id)}>Set as main</button>
            <ConfirmDelete label="photo" buttonLabel="Delete" busy={actions.busy} onDelete={() => actions.remove(photo)} />
          </div>}
        </li>;
      })}
    </ul>}
    {viewed && <PhotoViewer itemName={item.name} photo={viewed} onClose={() => setViewedId(undefined)} />}
  </div>;
}
