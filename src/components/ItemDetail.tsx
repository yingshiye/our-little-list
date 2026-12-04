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
import { priorities, StatusTag } from './ItemLabels';
import { ItemPrice } from './ItemPrice';
import { ItemQuickEdit } from './ItemQuickEdit';
import { ItemTalk, type SocialPeople } from './ItemTalk';
import { PhotoGallery, PhotoLoadFeedback, PhotoSaveFeedback, usePhotoUrls, type PhotoActions } from './Photos';
import { ConfirmDelete, ItemChoice, NotesField, OptionForm, QuantityField, useWrite } from './ShoppingForms';
import { FocusError, Icon, useFeedback } from './Feedback';
import { Disclosure } from './Disclosure';
import { useDeletionNotice } from './DeletionNotice';

export function ItemDetail({ item, list, options, storeHistory = options, photos = [], owner: isOwner, refresh, onDeleted, people }: { item: Item; list: List; options: Option[]; storeHistory?: readonly Option[]; photos?: Photo[]; owner: boolean; refresh: () => Promise<void>; onDeleted: () => Promise<void>; people?: SocialPeople }) {
  const location = useLocation();
  const from = location.state?.from;
  const origin = typeof from?.pathname === 'string' ? from.pathname : '';
  const listPath = origin === '/' || /^\/(partner|together)\/?$/i.test(origin)
    ? `/shopping${origin === '/' ? '' : origin}` : origin;
  const together = /^\/shopping\/together\/?$/i.test(listPath);
  const owner = isOwner && !/^\/shopping\/partner\/?$/i.test(listPath);
  const chat = together && Boolean(people);
  const deletion = useDeletionNotice();
  const chosen = options.find(option => option.id === item.chosen_option_id);
  const first = options[0];
  const [editing, setEditing] = useState<'new' | { id: string; focusPrice: boolean } | null>(() => {
    if (!owner || location.hash !== '#price') return null;
    const option = chosen ?? first;
    return option ? { id: option.id, focusPrice: true } : 'new';
  });
  const editingStore = editing && editing !== 'new' ? editing : undefined;
  const editedOption = options.find(option => option.id === editingStore?.id);
  const editStoreTrigger = useRef<HTMLButtonElement | null>(null);
  const detail = useRef<HTMLElement>(null);
  function deleted(name: string) {
    deletion.show(name);
    detail.current?.ownerDocument.defaultView?.scrollTo(0, 0);
  }
  const w = useWrite();
  const photoNotice = useFeedback();
  const storeNotice = useFeedback();
  const addStoreForm = useRef<HTMLFormElement>(null);
  const addedStoreCard = useRef<HTMLElement>(null);
  const primary = chosen ?? first;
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

  function editStore(id: string, trigger: HTMLButtonElement) {
    editStoreTrigger.current = trigger;
    flushSync(() => setEditing({ id, focusPrice: false }));
  }

  function chooseStore(id: string) {
    void w.run(async () => { await saveItem(item.id, { chosen_option_id: id }); await refresh(); });
  }

  async function removeStore(option: Option) {
    await deleteOption(option.id);
    await refresh();
    setEditing(null);
    deleted(storeTitle(option));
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
  function storeInfo(option: Option) {
    const checked = new Date(option.price_checked_at);
    const tax = option.currency === 'USD' && option.tax_rate != null ? `${option.tax_rate}% tax` : '';
    const amount = storeShipping(option);
    const shipping = amount == null ? '' : amount === 0 ? 'Free shipping'
      : `${formatStoreShipping(amount, option.currency)} shipping / order`;
    return {
      costs: [tax, shipping].filter(Boolean).join(' · '),
      productUrl: safeUrl(option.url),
      mapUrl: option.channel === 'in_person' ? safeUrl(option.map_url) : undefined,
      total: hasPrice(option) ? `${formatUSD(optionCost(option, item.quantity, list))} total for ${item.quantity}` : '',
      checked: <div className="option-checked">
        <p className="hint option-meta">Price checked: <time dateTime={option.price_checked_at} title={checked.toLocaleString()}>{relativeTime(option.price_checked_at)}</time></p>
        {Date.now() - checked.getTime() > 2 * 86400000 && <p className="tag">Price may have changed</p>}
      </div>,
    };
  }

  function justAddedProps(option: Option) {
    const justAdded = option.id === addedStoreId;
    return { ref: justAdded ? addedStoreCard : undefined, tabIndex: justAdded ? -1 : undefined };
  }

  const cardMotion = (index: number) => ({ initial: index < 4 ? liftIn : false, animate: settled, transition: { ...enter, delay: stagger(index + 1, 6) } } as const);

  function primaryDetails(option: Option) {
    const info = storeInfo(option);
    return <motion.article className="option-card primary-store" key={option.id} {...justAddedProps(option)} {...cardMotion(0)}>
      {option.id === addedStoreId && storeNotice.feedback}
      {lowest.includes(option.id) && <div className="tags"><span>Lowest</span></div>}
      {option.variant && <p className="option-variant">{option.variant}</p>}
      {hasPrice(option) ? <p>{[info.total, option.channel === 'online' && 'Online'].filter(Boolean).join(' · ')}</p>
        : <>
          <p className="tag">Add a price to include this store in your budget.</p>
          {option.channel === 'online' && <p>Online</p>}
        </>}
      {option.channel === 'in_person' && <p>In person<br />{option.address || 'Address not entered'}<br />{option.hours_note}</p>}
      {info.costs && <p>{info.costs}</p>}
      {info.checked}
      <div className="actions">
        {info.productUrl && <a className="store-link" href={info.productUrl} target="_blank" rel="noopener noreferrer">{'Open product link ↗'}</a>}
        {info.mapUrl && <a className="store-link" href={info.mapUrl} target="_blank" rel="noopener noreferrer">{'Open map ↗'}</a>}
        {item.chosen_option_id !== option.id && <button type="button" disabled={w.busy} onClick={() => chooseStore(option.id)}>Choose this</button>}
      </div>
    </motion.article>;
  }

  function otherStore(option: Option, index: number) {
    const info = storeInfo(option);
    const title = storeTitle(option);
    const meta = [option.channel === 'in_person' ? 'In person' : 'Online', option.variant, lowest.includes(option.id) && 'Lowest'].filter(Boolean).join(' · ');
    return <motion.article className="option-card other-store" key={option.id} {...justAddedProps(option)} {...cardMotion(index)}>
      {option.id === addedStoreId && storeNotice.feedback}
      <div className="other-store-row">
        <button type="button" className="store-open" aria-haspopup="dialog" aria-label={`Edit ${title}`} disabled={w.busy}
          onClick={event => editStore(option.id, event.currentTarget)}>
          <span><strong>{title}</strong><small>{meta}</small></span>
          <span>{hasPrice(option) ? <><strong>{formatUSD(optionCost(option, item.quantity, list))}</strong><small>{[option.currency === 'CNY' && `¥${option.price.toFixed(2)}`, item.quantity > 1 && `total for ${item.quantity}`].filter(Boolean).join(' · ')}</small></> : <small>No price</small>}</span>
        </button>
        <button type="button" disabled={w.busy} onClick={() => chooseStore(option.id)}>Choose</button>
      </div>
      {option.channel === 'in_person' && <p className="hint">{[option.address || 'Address not entered', option.hours_note].filter(Boolean).join(' · ')}</p>}
      {info.costs && <p className="hint">{info.costs}</p>}
      {info.checked}
      {(info.productUrl || info.mapUrl) && <div className="actions">
        {info.productUrl && <a className="store-link" href={info.productUrl} target="_blank" rel="noopener noreferrer">{'Open product link ↗'}</a>}
        {info.mapUrl && <a className="store-link" href={info.mapUrl} target="_blank" rel="noopener noreferrer">{'Open map ↗'}</a>}
      </div>}
    </motion.article>;
  }

  const others = options.filter(option => option.id !== primary?.id);
  const whereToBuy = <h2 id="where-to-buy" className="visually-hidden" tabIndex={-1}>Where to buy</h2>;
  const ownerContent = owner && <>
    <ItemQuickEdit item={item} chosen={chosen} first={first} history={storeHistory} fx={list.fx_cny_per_usd} refresh={refresh}
      nested={chat} afterHeading={chat ? undefined : detailPhoto}
      beforeStores={<><ItemChoice item={item} field="status" refresh={refresh} />{whereToBuy}</>}
      storeDetails={primary && primaryDetails(primary)}
      storeTrigger={primary && editingStore?.id === primary.id ? editStoreTrigger : undefined}
      onStore={(option, trigger) => option ? editStore(option.id, trigger) : openAddStore()} />
    <section className="other-stores" aria-label="Other stores">
      {others.length > 0 && <h2>Other stores</h2>}
      {others.map((option, index) => otherStore(option, index + 1))}
      <button type="button" className="primary" disabled={editing === 'new'} onClick={openAddStore}>Add a store</button>
      {editing === 'new' && <OptionForm ref={addStoreForm} itemId={item.id} history={storeHistory} fx={list.fx_cny_per_usd} onCancel={() => setEditing(null)} onSaved={addedStore} />}
    </section>
    <ItemChoice item={item} field="priority" refresh={refresh} />
    <QuantityField item={item} refresh={refresh} />
    <NotesField item={item} refresh={refresh} />
  </>;
  const partnerContent = !owner && <>
    <section className={chat ? 'item-overview in-chat' : 'item-overview'} aria-label="Wish overview">
      {!chat && <div className="overview-price">{price}</div>}
      <div className="tags"><span>{priorities[item.priority]}</span><StatusTag status={item.status} /></div>
      {item.notes && <p className="overview-notes">{item.notes}</p>}
    </section>
    {whereToBuy}{!options.length && <p>No stores yet.</p>}
    {options.map((option, index) => {
      const checked = new Date(option.price_checked_at);
      const tax = option.currency === 'USD' && option.tax_rate != null ? `${option.tax_rate}% tax` : '';
      const amount = storeShipping(option);
      const shipping = amount == null ? '' : amount === 0 ? 'Free shipping'
        : `${formatStoreShipping(amount, option.currency)} shipping / order`;
      const productUrl = safeUrl(option.url);
      const mapUrl = option.channel === 'in_person' ? safeUrl(option.map_url) : undefined;
      const badges = [item.chosen_option_id === option.id && 'Chosen', lowest.includes(option.id) && 'Lowest'].filter(Boolean) as string[];
      const online = option.channel === 'online';
      return <motion.article className="option-card" key={option.id}
        initial={index < 4 ? liftIn : false} animate={settled} transition={{ ...enter, delay: stagger(index + 1, 6) }}>
        <div className="option-head"><h3>{storeTitle(option)}</h3>{badges.length > 0 && <div className="tags">{badges.map(label => <span key={label}>{label}</span>)}</div>}</div>
        {option.variant && <p className="option-variant">{option.variant}</p>}
        {hasPrice(option)
          ? <p>{[`${option.currency === 'CNY' ? '¥' : '$'}${option.price.toFixed(2)}`, `${formatUSD(optionCost(option, item.quantity, list))} total for ${item.quantity}`, online && 'Online'].filter(Boolean).join(' · ')}</p>
          : <>
            <p className="tag">Add a price to include this store in your budget.</p>
            {online && <p>Online</p>}
          </>}
        {option.channel === 'in_person' && <p>
          In person<br />{option.address || 'Address not entered'}<br />{option.hours_note}
        </p>}
        {(tax || shipping) && <p>{[tax, shipping].filter(Boolean).join(' · ')}</p>}
        {mapUrl && <p><a href={mapUrl} target="_blank" rel="noopener noreferrer">Open map ↗</a></p>}
        {productUrl && <p className="hint option-meta"><a href={productUrl} target="_blank" rel="noopener noreferrer">Open product link ↗</a></p>}
        <div className="option-checked">
          <p className="hint option-meta">Price checked: <time dateTime={option.price_checked_at} title={checked.toLocaleString()}>{relativeTime(option.price_checked_at)}</time></p>
          {Date.now() - checked.getTime() > 2 * 86400000 && <p className="tag">Price may have changed</p>}
        </div>
      </motion.article>;
    })}
    {!owner && <dl className="readonly">{item.quantity > 1 && !options.some(hasPrice) && <div><dt>Quantity</dt><dd>{item.quantity}</dd></div>}{item.notes?.trim() && <div className="readonly-notes"><dt>Notes</dt><dd>{item.notes}</dd></div>}</dl>}
  </>;
  const detailContent = <>
    {owner ? ownerContent : partnerContent}
    {w.error && <FocusError message={w.error} />}
  </>;
  const dangerZone = owner && <section className="delete-item">
      <ConfirmDelete label="wish" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteItem(item.id); await onDeleted(); }); }} />
    </section>;
  return <section ref={detail} className="item-detail">{deletion.feedback}<Link state={{ restoreKey: from?.key }} to={listPath || (isOwner ? '/shopping' : '/shopping/partner')}>← Back to list</Link>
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
      {!owner && <><h1>{item.name}</h1>{detailPhoto}</>}
      {detailContent}
      {people ? <ItemTalk key={item.id} itemId={item.id} people={people} mode={owner ? 'edit' : 'partner'} onDeleted={name => deletion.show(name)}>
        {dangerZone}
      </ItemTalk> : dangerZone}
    </>}
    {owner && editingStore && editedOption && <OptionForm itemId={item.id} previous={editedOption}
      history={storeHistory} fx={list.fx_cny_per_usd} sheet={{ trigger: editStoreTrigger, focusPrice: editingStore.focusPrice }}
      onCancel={() => setEditing(null)} onDelete={() => removeStore(editedOption)}
      onSaved={async () => { await refresh(); setEditing(null); }} />}
  </section>;
}
