import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { motion } from 'motion/react';
import { Link, useLocation } from 'react-router-dom';
import type { Item, List, Option, Photo } from '../lib/types';
import { storeShipping, formatUSD, hasPrice, lowestOptions, optionCost } from '../lib/money';
import { deletePhoto, replacePhoto, uploadPhoto } from '../lib/photos';
import { deleteItem, deleteOption, saveErrorMessage, saveItem } from '../lib/shopping';
import { formatStoreShipping, relativeTime, safeUrl, storeTitle } from '../lib/stores';
import { enter, liftIn, settled, stagger } from '../motion';
import { priorities, statuses, StatusTag } from './ItemLabels';
import { ItemPrice } from './ItemPrice';
import { ItemQuickEdit } from './ItemQuickEdit';
import { ItemTalk, type SocialPeople } from './ItemTalk';
import { PhotoGallery, PhotoLoadFeedback, PhotoSaveFeedback, usePhotoUrls, type PhotoActions } from './Photos';
import { ConfirmDelete, ItemForm, OptionForm, useWrite } from './ShoppingForms';
import { FocusError, Icon, useFeedback } from './Feedback';
import { Disclosure } from './Disclosure';
import { FocusableDisclosure, type DisclosureHandle } from './FocusableDisclosure';
import { useDeletionNotice } from './DeletionNotice';

export function ItemDetail({ item, list, options, storeHistory = options, photos = [], owner: isOwner, refresh, onDeleted, people }: { item: Item; list: List; options: Option[]; storeHistory?: readonly Option[]; photos?: Photo[]; owner: boolean; refresh: () => Promise<void>; onDeleted: () => Promise<void>; people?: SocialPeople }) {
  const location = useLocation();
  const from = location.state?.from;
  const together = /^\/together\/?$/i.test(from?.pathname ?? '');
  const owner = isOwner && !/^\/partner\/?$/i.test(from?.pathname ?? '');
  const chat = together && Boolean(people);
  const deletion = useDeletionNotice();
  const chosen = options.find(option => option.id === item.chosen_option_id);
  const first = options[0];
  const summaryOption = owner && !chat ? chosen ?? first : undefined;
  const [editing, setEditing] = useState<'new' | { id: string; focusPrice: boolean } | null>(() => {
    if (!owner || location.hash !== '#price') return null;
    const option = chosen ?? first;
    return option ? { id: option.id, focusPrice: true } : 'new';
  });
  const editingStore = editing && editing !== 'new' ? editing : undefined;
  const editedOption = options.find(option => option.id === editingStore?.id);
  const editStoreTrigger = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLElement>(null);
  const details = useRef<DisclosureHandle>(null);
  function deleted(name: string) {
    deletion.show(name);
    detail.current?.ownerDocument.defaultView?.scrollTo(0, 0);
  }
  const w = useWrite();
  const photoNotice = useFeedback();
  const storeNotice = useFeedback();
  const addStoreForm = useRef<HTMLFormElement>(null);
  const addedStoreCard = useRef<HTMLElement>(null);
  const [addedStoreId, setAddedStoreId] = useState<string>();
  useEffect(() => {
    const card = addedStoreCard.current;
    card?.scrollIntoView({ block: 'start' });
    card?.focus({ preventScroll: true });
  }, [addedStoreId]);

  function openAddStore() {
    // Mount and focus within the tap that opened the form.
    flushSync(() => setEditing('new'));
    const form = addStoreForm.current;
    form?.scrollIntoView({ block: 'start' });
    form?.querySelector<HTMLInputElement>('[name="store-name"]')?.focus({ preventScroll: true });
  }

  async function addedStore(saved: Option) {
    await refresh();
    setEditing(current => current === 'new' ? null : current);
    setAddedStoreId(saved.id);
    storeNotice.show('Store added');
  }

  const [uploading, setUploading] = useState(false);
  const [photoFailure, setPhotoFailure] = useState<{ file: File; old?: Photo; uploaded: boolean; message: string }>();
  const mainPhoto = photos.find(photo => photo.id === item.main_photo_id) ?? photos[0];
  const photoLoad = usePhotoUrls(photos.map(photo => !chat && photo.id === mainPhoto?.id ? photo.path_full : photo.path_thumb));

  function savePhoto(file: File, old?: Photo, uploaded = false) {
    void w.run(async () => {
      setPhotoFailure(undefined);
      photoNotice.clear();
      setUploading(true);
      try {
        if (!uploaded) {
          const input = { ownerId: item.owner_id, itemId: item.id, file };
          if (old) await replacePhoto({ ...input, old });
          else await uploadPhoto(input);
          uploaded = true;
        }
        await refresh();
        photoNotice.show();
      } catch (error) {
        const message = uploaded ? 'Photo saved, but could not refresh the wish.' : `Could not upload ${file.name || 'the pasted photo'}.`;
        setPhotoFailure({ file, old, uploaded, message: `${message} ${saveErrorMessage(error)}` });
      } finally {
        setUploading(false);
      }
    });
  }

  useEffect(() => {
    const view = detail.current?.ownerDocument.defaultView;
    if (!owner || photos.length > 1 || !view) return;
    function paste(event: ClipboardEvent) {
      const file = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'))
        ?? Array.from(event.clipboardData?.items ?? []).find(data => data.kind === 'file' && data.type.startsWith('image/'))?.getAsFile();
      if (!file || event.defaultPrevented) return;
      event.preventDefault();
      if (!w.busy) savePhoto(file);
    }
    view.addEventListener('paste', paste);
    return () => view.removeEventListener('paste', paste);
  });

  const photoActions: PhotoActions | undefined = owner ? {
    busy: w.busy,
    save: file => savePhoto(file, photos[0]),
    remove: photo => { void w.run(async () => { await deletePhoto(photo); await refresh(); deleted('Photo'); }); },
  } : undefined;
  const lowest = lowestOptions(options, item.quantity, list);
  const thumbnail = mainPhoto && photoLoad.urls.get(mainPhoto.path_thumb);
  const photoFeedback = <>
    {photoNotice.feedback}
    {uploading && <p role="status">Uploading photo…</p>}
    {photoFailure && <PhotoSaveFeedback error={photoFailure.message}
      retry={() => savePhoto(photoFailure.file, photoFailure.old, photoFailure.uploaded)} />}
  </>;
  const detailPhoto = <>
    <PhotoGallery item={item} mainPhoto={mainPhoto} photos={photos} urls={photoLoad.urls} loading={photoLoad.loading} actions={photoActions} />
    <PhotoLoadFeedback {...photoLoad} />
    {owner && photoFeedback}
  </>;
  const price = chosen && hasPrice(chosen)
    ? <ItemPrice option={chosen} quantity={item.quantity} priceUsd={optionCost(chosen, item.quantity, list)} list={list} />
    : owner ? <Link to="#price" state={location.state}>Add a price</Link> : 'Price not entered';
  const detailContent = <>
    <section className="item-overview" aria-label="Wish overview">
      {!chat && !owner && <div className="overview-price">{price}</div>}
      {(!owner || chat) && (chosen ? <a href="#where-to-buy"><Icon kind="store" />{storeTitle(chosen)}</a>
        : <a href="#where-to-buy"><Icon kind="store" />No store picked <span aria-hidden="true">↓</span></a>)}
      <div className="tags"><span>{priorities[item.priority]}</span><StatusTag status={item.status} /></div>
      {item.notes && <p className="overview-notes">{item.notes}</p>}
    </section>
    <h2 id="where-to-buy" tabIndex={-1}>Where to buy</h2>{!options.length && <p>No stores yet.</p>}
    {options.map((option, index) => {
      const checked = new Date(option.price_checked_at);
      const tax = option.currency === 'USD' && option.tax_rate != null ? `${option.tax_rate}% tax` : '';
      const amount = storeShipping(option);
      const shipping = amount == null ? '' : amount === 0 ? 'Free shipping'
        : `${formatStoreShipping(amount, option.currency)} shipping / order`;
      const productUrl = safeUrl(option.url);
      const mapUrl = option.channel === 'in_person' ? safeUrl(option.map_url) : undefined;
      const justAdded = option.id === addedStoreId;
      const summarized = summaryOption?.id === option.id;
      const badges = [!owner && item.chosen_option_id === option.id && 'Chosen', lowest.includes(option.id) && 'Lowest'].filter(Boolean) as string[];
      const online = !summarized && option.channel === 'online';
      return <motion.article className="option-card" key={option.id} ref={justAdded ? addedStoreCard : undefined} tabIndex={justAdded ? -1 : undefined}
        initial={index < 4 ? liftIn : false} animate={settled} transition={{ ...enter, delay: stagger(index + 1, 6) }}>
        <div className="option-head"><h3>{storeTitle(option)}</h3>{badges.length > 0 && <div className="tags">{badges.map(label => <span key={label}>{label}</span>)}</div>}</div>
        {justAdded && storeNotice.feedback}
        {option.variant && <p className="option-variant">{option.variant}</p>}
        {hasPrice(option)
          ? <p>{[!summarized && `${option.currency === 'CNY' ? '¥' : '$'}${option.price.toFixed(2)}`, `${formatUSD(optionCost(option, item.quantity, list))} total for ${item.quantity}`, online && 'Online'].filter(Boolean).join(' · ')}</p>
          : <>
            {!summarized && <p className="tag">Add a price to include this store in your budget.</p>}
            {online && <p>Online</p>}
          </>}
        {option.channel === 'in_person' && <p>
          {!summarized && <>In person<br /></>}{option.address || 'Address not entered'}<br />{option.hours_note}
        </p>}
        {(tax || shipping) && <p>{[tax, shipping].filter(Boolean).join(' · ')}</p>}
        {mapUrl && <p><a href={mapUrl} target="_blank" rel="noopener noreferrer">Open map ↗</a></p>}
        <div className="option-checked">
          <p className="hint option-meta">{!summarized && productUrl && <><a href={productUrl} target="_blank" rel="noopener noreferrer">Open product link ↗</a> · </>}Price checked: <time dateTime={option.price_checked_at} title={checked.toLocaleString()}>{relativeTime(option.price_checked_at)}</time></p>
          {Date.now() - checked.getTime() > 2 * 86400000 && <p className="tag">Price may have changed</p>}
        </div>
        {owner && <div className="actions">
          {item.chosen_option_id === option.id ? <strong>Chosen ✓</strong> : <button disabled={w.busy} onClick={() => { void w.run(async () => { await saveItem(item.id, { chosen_option_id: option.id }); await refresh(); }); }}>Choose this</button>}
          <button type="button" ref={editingStore?.id === option.id ? editStoreTrigger : undefined}
            aria-haspopup="dialog" disabled={w.busy}
            onClick={() => flushSync(() => setEditing({ id: option.id, focusPrice: false }))}>Edit</button>
          <button className="danger" onClick={() => document.getElementById(`remove-${option.id}`)?.querySelector('button')?.focus()}>Remove</button>
        </div>}
      </motion.article>;
    })}
    {owner && <>
      <button type="button" className="primary" disabled={editing === 'new'} onClick={openAddStore}>Add a store</button>
      {editing === 'new' && <OptionForm ref={addStoreForm} itemId={item.id} history={storeHistory} fx={list.fx_cny_per_usd} onCancel={() => setEditing(null)} onSaved={addedStore} />}
    </>}
    {owner ? <FocusableDisclosure ref={details} className="edit-details" summary={() => <>
      <strong>Edit details</strong><span>{priorities[item.priority]} · Qty {item.quantity} · {statuses[item.status]}</span>
    </>}>
      <ItemForm item={item} refresh={refresh} onSaved={button => details.current?.reveal(button)} />
    </FocusableDisclosure> : <dl className="readonly">{([['Priority', priorities[item.priority]], ['Quantity', item.quantity], ['Status', statuses[item.status]], ...(['ordered', 'arrived'].includes(item.status) ? [['Actual spent', item.actual_amount != null ? `${item.actual_currency} ${item.actual_amount.toFixed(2)}` : 'Not entered']] : [])] as [string, ReactNode][]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}{item.notes?.trim() && <div className="readonly-notes"><dt>Notes</dt><dd>{item.notes}</dd></div>}</dl>}
    {w.error && <FocusError message={w.error} />}
  </>;
  const dangerZone = owner && <section className="delete-item"><h2>Danger zone</h2>
      {options.map(option => <div key={option.id} id={`remove-${option.id}`}><span>{storeTitle(option)}</span>
        <ConfirmDelete label="store" buttonLabel="Remove" busy={w.busy} onDelete={() => { void w.run(async () => {
          await deleteOption(option.id); await refresh(); setEditing(null); deleted(storeTitle(option));
        }); }} /></div>)}
      <ConfirmDelete label="item" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteItem(item.id); await onDeleted(); }); }} />
    </section>;
  return <section ref={detail} className="item-detail">{deletion.feedback}<Link state={{ restoreKey: from?.key }} to={from?.pathname ?? (isOwner ? '/' : '/partner')}>← Back to list</Link>
    {chat && people ? <>
      <section className="chat-item-summary" aria-label="Wish summary" aria-busy={photoLoad.loading || undefined}>
        <div className="item-thumb" aria-hidden="true">
          {thumbnail ? <img src={thumbnail} alt="" /> : <span className="photo-placeholder"><Icon kind="store" /></span>}
        </div>
        <div className="chat-item-copy">
          <h1>{item.name}</h1>
          <div className="chat-item-meta">
            <span className="overview-price">{price}</span>
            <span>{chosen ? storeTitle(chosen) : 'No store picked'}</span>
            <span className="chat-item-owner">{(isOwner ? people.me : people.partner).display_name}</span>
          </div>
        </div>
      </section>
      <PhotoLoadFeedback {...photoLoad} />
      {owner && photoFeedback}
      <ItemTalk key={item.id} itemId={item.id} people={people} mode="chat" onDeleted={name => deletion.show(name)}>
        <Disclosure className="chat-item-details" initialOpen={location.hash === '#price'} summary={() => 'Details and stores'}>
          {detailContent}
          {dangerZone}
        </Disclosure>
      </ItemTalk>
    </> : <>
      {owner ? <ItemQuickEdit item={item} chosen={chosen} first={first} history={storeHistory} fx={list.fx_cny_per_usd} refresh={refresh} afterHeading={detailPhoto} />
        : <><h1>{item.name}</h1>{detailPhoto}</>}
      {detailContent}
      {people ? <ItemTalk key={item.id} itemId={item.id} people={people} mode={owner ? 'edit' : 'partner'} onDeleted={name => deletion.show(name)}>
        {dangerZone}
      </ItemTalk> : dangerZone}
    </>}
    {owner && editingStore && editedOption && <OptionForm itemId={item.id} previous={editedOption}
      history={storeHistory} fx={list.fx_cny_per_usd} sheet={{ trigger: editStoreTrigger, focusPrice: editingStore.focusPrice }}
      onCancel={() => setEditing(null)} onSaved={async () => { await refresh(); setEditing(null); }} />}
  </section>;
}
