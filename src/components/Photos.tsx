import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { signedUrls } from '../lib/photos';
import type { Item, Photo } from '../lib/types';
import { ConfirmDelete } from './ShoppingForms';
import { FocusError } from './Feedback';
import { useSlowLoad } from './Loading';

const emptyUrls: ReadonlyMap<string, string> = new Map();

export function usePhotoUrls(paths: string[]) {
  const request = JSON.stringify(paths);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ request: string; attempt: number; urls: ReadonlyMap<string, string>; failed: boolean }>();
  const loading = paths.length > 0 && (result?.request !== request || result.attempt !== attempt);
  const slow = useSlowLoad(loading, `${request}:${attempt}`);
  useEffect(() => {
    const requested = JSON.parse(request) as string[];
    if (!requested.length) return;
    let active = true;
    void signedUrls(requested, undefined, attempt > 0).then(urls => {
      if (active) setResult({ request, attempt, urls, failed: requested.some(path => !urls.has(path)) });
    }).catch(() => {
      if (active) setResult(previous => ({
        request, attempt, urls: previous?.request === request ? previous.urls : emptyUrls, failed: true,
      }));
    });
    return () => { active = false; };
  }, [request, attempt]);
  return {
    urls: result?.urls ?? emptyUrls,
    loading,
    failed: paths.length > 0 && !loading && Boolean(result?.failed),
    slow,
    retry: () => setAttempt(n => n + 1),
  };
}

export function PhotoLoadFeedback({ loading, failed, slow, retry }: ReturnType<typeof usePhotoUrls>) {
  return <>
    {loading && <p role="status" className={slow ? undefined : 'visually-hidden'}>
      {slow ? 'Photos are taking longer than usual.' : 'Loading photos…'}
    </p>}
    {failed && <p role="status">Could not load photos.</p>}
    {(failed || slow) && <button type="button" onClick={retry}>Try again</button>}
  </>;
}

export function PhotoSaveFeedback({ error, retry }: { error: string; retry: () => void }) {
  return <div className="photo-errors">
    <FocusError message={error} />
    <button type="button" onClick={retry}>Retry</button>
  </div>;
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
  const load = usePhotoUrls([photo.path_full]);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  const url = load.urls.get(photo.path_full);
  return <dialog ref={dialog} className="photo-viewer" aria-label={`Photo of ${itemName}`} onClose={onClose}>
    <form method="dialog"><button autoFocus>Close photo</button></form>
    <span aria-busy={load.loading || undefined}>
      <PhotoImage key={url} path={photo.path_full} url={url} urlPending={load.loading} name={itemName} width={photo.width} height={photo.height} />
    </span>
    <PhotoLoadFeedback {...load} />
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
  return <div className="photo-gallery" aria-busy={loading || undefined}>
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
