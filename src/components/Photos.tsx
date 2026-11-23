import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { signedUrls } from '../lib/photos';
import type { Item, Photo } from '../lib/types';
import { ConfirmDelete } from './ShoppingForms';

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

export function PhotoImage({ path, url, urlPending = false, name, width, height }: {
  path?: string; url?: string; urlPending?: boolean; name: string; width: number; height: number;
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
    if (!path || !source || retried.current) {
      setFailed(true);
      return;
    }
    retried.current = true;
    void signedUrls([path], source).then(urls => {
      const renewed = urls.get(path);
      if (renewed) setReplacement(renewed);
      else setFailed(true);
    }).catch(() => { setFailed(true); });
  }
  const unavailable = failed || Boolean(path && !source && !urlPending);
  const placeholder = <span className="photo-placeholder" aria-hidden="true" style={{ width, aspectRatio: `${width} / ${height}` }}>
    {unavailable ? '▧' : null}
  </span>;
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
  save: (file: File) => void;
  remove: (photo: Photo) => void;
};

function PhotoOptions({ itemName, busy, onClose, onView, onReplace, onDelete }: {
  itemName: string; busy: boolean; onClose: () => void; onView: () => void; onReplace?: () => void; onDelete: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    firstAction.current?.focus({ preventScroll: true });
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="quick-edit-sheet" role="dialog" aria-modal="true" aria-label={`Photo options for ${itemName}`}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="quick-edit-sheet-panel photo-options">
      <button type="button" ref={firstAction} onClick={onView}>View photo</button>
      {onReplace && <button type="button" disabled={busy} onClick={() => {
        // The picker is outside the modal and needs to open in this click event.
        dialog.current?.close();
        onReplace();
      }}>Replace photo</button>}
      <ConfirmDelete label="photo" busy={busy} onDelete={onDelete} />
      <button type="button" onClick={onClose}>Cancel</button>
    </div>
  </dialog>;
}

export function PhotoGallery({ item, mainPhoto, photos, urls, loading, actions }: {
  item: Item; mainPhoto: Photo | undefined; photos: Photo[]; urls: ReadonlyMap<string, string>; loading: boolean; actions?: PhotoActions;
}) {
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<{ id: string; mode: 'options' | 'viewer' }>();
  const selected = photos.find(photo => photo.id === selection?.id);
  useLayoutEffect(() => {
    if (selected || !trigger.current) return;
    trigger.current.focus({ preventScroll: true });
    trigger.current = null;
  }, [selected]);

  const dismiss = () => setSelection(undefined);
  const pick = () => input.current?.click();
  const canPick = actions && photos.length <= 1;

  function photoButton(photo: Photo, main: boolean, description: string) {
    const path = main ? photo.path_full : photo.path_thumb;
    const url = urls.get(path);
    return <button className={main ? 'photo-zoom photo-hero' : 'photo-zoom'} type="button" aria-haspopup="dialog"
      aria-label={`${description}, ${actions ? 'open options' : 'open viewer'}`}
      onClick={event => {
        trigger.current = event.currentTarget;
        setSelection({ id: photo.id, mode: actions ? 'options' : 'viewer' });
      }}>
      <PhotoImage key={url} path={path} url={url} urlPending={loading} name={description}
        width={main ? photo.width : 112} height={main ? photo.height : 112} />
    </button>;
  }

  if (!mainPhoto && !actions) return null;
  const remaining = photos.filter(photo => photo.id !== mainPhoto?.id);
  return <div className="photo-gallery">
    {mainPhoto ? photoButton(mainPhoto, true, `Photo of ${item.name}`)
      : <button className="photo-add" type="button" disabled={actions?.busy} onClick={pick}>Add photo</button>}
    {remaining.length > 0 && <ul className="photo-thumbnails">
      {remaining.map((photo, index) => <li key={photo.id}>
        {photoButton(photo, false, `Photo ${index + 2} of ${item.name}`)}
      </li>)}
    </ul>}
    {canPick && <input ref={input} hidden type="file" accept="image/*" disabled={actions.busy} onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) actions.save(file);
    }} />}
    {selected && (selection?.mode === 'viewer'
      ? <PhotoViewer itemName={item.name} photo={selected} onClose={dismiss} />
      : actions && <PhotoOptions itemName={item.name} busy={actions.busy} onClose={dismiss}
        onView={() => setSelection({ id: selected.id, mode: 'viewer' })}
        onReplace={canPick ? () => { dismiss(); pick(); } : undefined}
        onDelete={() => { dismiss(); actions.remove(selected); }} />)}
  </div>;
}
