import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { motion } from 'motion/react';
import { Link, Route, Routes, useInRouterContext, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { signOut } from '../lib/account';
import { budgetProgressWidths } from '../lib/listview';
import type { Budget, Item, List, Option, Photo, Profile } from '../lib/types';
import { budgetSummary, formatUSD, hasCnyItems, hasPrice, lowestOptions, optionCost } from '../lib/money';
import { deletePhoto, replacePhoto, uploadPhoto } from '../lib/photos';
import { deleteItem, deleteOption, errorMessage, loadNotebook, readActivity, rememberActivity, saveItem, type NotebookData } from '../lib/shopping';
import { loadSocial, type SocialData } from '../lib/social';
import { formatStoreShipping, relativeTime, safeUrl, storeTitle } from '../lib/stores';
import { enter, liftIn, pageIn, settled, stagger } from '../motion';
import { Avatar, defaultColors } from './Avatar';
import { priorities, statuses } from './ItemLabels';
import { ItemCollection, readPreferences, type DepartingWish } from './ItemCollection';
import { ItemPrice } from './ItemPrice';
import { ItemQuickEdit } from './ItemQuickEdit';
import { ItemTalk, type SocialPeople } from './ItemTalk';
import { PhotoGallery, usePhotoUrls, type PhotoActions } from './Photos';
import { ActivityForm, ConfirmDelete, ItemForm, OptionForm, QuickAdd, useWrite } from './ShoppingForms';
import { FocusError, Icon, useFeedback } from './Feedback';
import { Disclosure } from './Disclosure';
import { FocusableDisclosure, type DisclosureHandle } from './FocusableDisclosure';
import { useDeletionNotice } from './DeletionNotice';
import { RouteScroll } from './RouteScroll';

function BudgetLink({ to, children }: { to: string; children: React.ReactNode }) {
  const { pathname, key } = useLocation();
  return <Link state={{ from: { pathname, key } }} to={to}>{children}</Link>;
}

export function BudgetPanel({ items, options, budget, list, person, readOnly = false }: {
  items: Item[]; options: Option[]; budget?: Budget; list: List;
  readOnly?: boolean;
  person?: Pick<Profile, 'display_name' | 'animal' | 'color'>;
}) {
  const s = budgetSummary(items, options, budget, list);
  const amount = budget?.amount_usd ?? 0;
  const total = s.spent + s.expected;
  const over = total - amount;
  const isOver = amount > 0 && over > 0;
  const wasOver = useRef(isOver);
  const [shake, setShake] = useState(false);
  useEffect(() => {
    setShake(isOver && !wasOver.current);
    wasOver.current = isOver;
  }, [isOver]);
  const { spentWidth, expectedWidth } = budgetProgressWidths(amount, s.spent, s.expected);
  const routed = useInRouterContext();
  const rows = [
    ['Budget', budget ? formatUSD(amount) : '—'], ['Spent', formatUSD(s.spent)],
    ['Planned', formatUSD(s.expected)], ['Left', budget ? formatUSD(s.remaining) : '—'],
    ['Only if on sale', formatUSD(s.ifDeal)],
  ];
  if (budget?.forwarding_amount != null || hasCnyItems(items, options)) {
    const shipping = budget?.forwarding_amount != null
      ? `${budget.forwarding_currency === 'CNY' ? '¥' : '$'}${budget.forwarding_amount.toFixed(2)} · ${budget.forwarding_paid ? 'Paid' : 'Estimated'} · ${formatUSD(s.forwarding)} included`
      : formatUSD(s.forwarding);
    rows.push(['Shipping from China', shipping]);
  }
  function attention(count: number, field: 'unpriced' | 'unchosen') {
    if (!count) return null;
    const item = items.find(i => budgetSummary([i], options, undefined, list)[field] > 0);
    if (!item) return null;
    const label = field === 'unpriced' ? (count === 1 ? 'item needs a price' : 'items need a price') : (count === 1 ? 'item has no store picked' : 'items have no store picked');
    const to = `/items/${item.id}#price`;
    const text = <><Icon kind="flag" />{count} {label}</>;
    return <div>{routed ? <BudgetLink to={to}>{text}</BudgetLink> : <a href={to}>{text}</a>}</div>;
  }
  return <section className="budget" style={person ? { '--personal': person.color } as CSSProperties : undefined}>
    <h2 className="budget-heading">{person ? <><Avatar animal={person.animal} color={person.color} size={36} /><span>{person.display_name}</span></> : 'My budget'}</h2>
    {budget ? <p className="budget-main"><strong className={s.remaining < 0 ? 'budget-warning' : undefined}>{s.remaining < 0 ? `Over by ${formatUSD(-s.remaining)}` : `${formatUSD(s.remaining)} left`}</strong> of {formatUSD(amount)}</p>
      : readOnly ? <p>{person?.display_name} hasn’t set a budget yet.</p> : routed ? <Link to="/settings">Set your budget</Link> : <a href="/settings">Set your budget</a>}
    {amount > 0 && <>
      <div className={isOver ? 'budget-progress is-over' : 'budget-progress'} data-shake={shake ? true : undefined} role="progressbar"
        aria-valuenow={Math.min(total, amount)} aria-valuemax={amount}
        aria-label={`Spent and planned ${formatUSD(total)} of ${formatUSD(amount)}`}>
        <span className="budget-spent" style={{ transform: `scaleX(${spentWidth / 100})` }} />
        <span className="budget-expected" style={{ transform: `translateX(${spentWidth}%) scaleX(${expectedWidth / 100})` }} />
      </div>
    </>}
    {budget && <p className="budget-caption">Spent {formatUSD(s.spent)} · Planned {formatUSD(s.expected)}</p>}
    {attention(s.unpriced, 'unpriced')}{attention(s.unchosen, 'unchosen')}
    <Disclosure summary={() => 'Details'}><dl className="summary-grid">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></Disclosure>
  </section>;
}
export function ItemDetail({ item, list, options, storeHistory = options, photos = [], owner: isOwner, refresh, onDeleted, people }: { item: Item; list: List; options: Option[]; storeHistory?: readonly Option[]; photos?: Photo[]; owner: boolean; refresh: () => Promise<void>; onDeleted: () => Promise<void>; people?: SocialPeople }) {
  const location = useLocation();
  const from = location.state?.from;
  const together = /^\/together\/?$/i.test(from?.pathname ?? '');
  const owner = isOwner && !/^\/partner\/?$/i.test(from?.pathname ?? '');
  const chat = together && Boolean(people);
  const deletion = useDeletionNotice();
  const chosen = options.find(option => option.id === item.chosen_option_id);
  const [editing, setEditing] = useState<string | null>(owner && location.hash === '#price' ? chosen?.id ?? options[0]?.id ?? 'new' : null);
  const details = useRef<DisclosureHandle>(null);
  function deleted(name: string) {
    deletion.show(name);
    window.scrollTo(0, 0);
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
  const photoAlert = useRef<HTMLUListElement>(null);
  const [photoError, setPhotoError] = useState('');
  useEffect(() => { if (photoError) photoAlert.current?.focus(); }, [photoError]);
  const mainPhoto = photos.find(photo => photo.id === item.main_photo_id) ?? photos[0];
  const { urls, loading: photoUrlsLoading } = usePhotoUrls(photos.map(photo => !chat && photo.id === mainPhoto?.id ? photo.path_full : photo.path_thumb));

  function savePhoto(file: File, old?: Photo) {
    void w.run(async () => {
      setPhotoError('');
      photoNotice.clear();
      setUploading(true);
      try {
        const input = { ownerId: item.owner_id, itemId: item.id, file };
        try {
          if (old) await replacePhoto({ ...input, old });
          else await uploadPhoto(input);
        } catch (error) {
          setPhotoError(`${file.name || 'Pasted photo'} — ${errorMessage(error)}`);
          return;
        }
        await refresh();
        photoNotice.show();
      } finally {
        setUploading(false);
      }
    });
  }

  useEffect(() => {
    if (!owner || photos.length > 1) return;
    function paste(event: ClipboardEvent) {
      const file = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'))
        ?? Array.from(event.clipboardData?.items ?? []).find(data => data.kind === 'file' && data.type.startsWith('image/'))?.getAsFile();
      if (!file || event.defaultPrevented) return;
      event.preventDefault();
      if (!w.busy) savePhoto(file);
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  });

  const photoActions: PhotoActions | undefined = owner ? {
    busy: w.busy,
    save: file => savePhoto(file, photos[0]),
    remove: photo => { void w.run(async () => { await deletePhoto(photo); await refresh(); deleted('Photo'); }); },
  } : undefined;
  const lowest = lowestOptions(options, item.quantity, list);
  const thumbnail = mainPhoto && urls.get(mainPhoto.path_thumb);
  const photoFeedback = <>
    {photoNotice.feedback}
    {uploading && <p role="status">Uploading photo…</p>}
    {photoError && <ul className="photo-errors" role="alert" tabIndex={-1} ref={photoAlert}><li>{photoError}</li></ul>}
  </>;
  const detailPhoto = <>
    <PhotoGallery item={item} mainPhoto={mainPhoto} photos={photos} urls={urls} loading={photoUrlsLoading} actions={photoActions} />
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
      <div className="tags"><span>{priorities[item.priority]}</span><span className="tag-status">{statuses[item.status]}</span></div>
      {item.notes && <p className="overview-notes">{item.notes}</p>}
    </section>
    <h2 id="where-to-buy" tabIndex={-1}>Where to buy</h2>{!options.length && <p>No stores yet.</p>}
    {options.map((option, index) => {
      const checked = new Date(option.price_checked_at);
      const tax = option.currency === 'USD' && option.tax_rate != null ? `${option.tax_rate}% tax` : '';
      const shipping = option.shipping_amount == null ? '' : option.shipping_amount === 0 ? 'Free shipping'
        : `${formatStoreShipping(option.shipping_amount, option.shipping_currency)} shipping / order`;
      const productUrl = safeUrl(option.url);
      const mapUrl = option.channel === 'in_person' ? safeUrl(option.map_url) : undefined;
      const justAdded = option.id === addedStoreId;
      return <motion.article className="option-card" key={option.id} ref={justAdded ? addedStoreCard : undefined} tabIndex={justAdded ? -1 : undefined}
        initial={index < 4 ? liftIn : false} animate={settled} transition={{ ...enter, delay: stagger(index + 1, 6) }}>
        <h3>{storeTitle(option)}</h3>
        {justAdded && storeNotice.feedback}
        {option.variant && <p className="option-variant">{option.variant}</p>}
        <div className="tags">
          {!owner && item.chosen_option_id === option.id && <span>Chosen</span>}
          {lowest.includes(option.id) && <span>Lowest</span>}
        </div>
        {hasPrice(option)
          ? <p>{option.currency === 'CNY' ? '¥' : '$'}{option.price.toFixed(2)} · {formatUSD(optionCost(option, item.quantity, list))} total for {item.quantity}</p>
          : <p className="tag">Add a price to include this store in your budget.</p>}
        <p>{option.channel === 'online' ? 'Online' : 'In person'}{option.channel === 'in_person' && <><br />{option.address || 'Address not entered'}<br />{option.hours_note}</>}</p>
        {(tax || shipping) && <p>{[tax, shipping].filter(Boolean).join(' · ')}</p>}
        {productUrl && <p><a href={productUrl} target="_blank" rel="noopener noreferrer">Open product link ↗</a></p>}
        {mapUrl && <p><a href={mapUrl} target="_blank" rel="noopener noreferrer">Open map ↗</a></p>}
        <p className="hint">Price checked: <time dateTime={option.price_checked_at} title={checked.toLocaleString()}>{relativeTime(option.price_checked_at)}</time></p>
        {Date.now() - checked.getTime() > 2 * 86400000 && <p className="tag">Price may have changed</p>}
        {owner && <><div className="actions">
          {item.chosen_option_id === option.id ? <strong>Chosen ✓</strong> : <button disabled={w.busy} onClick={() => { void w.run(async () => { await saveItem(item.id, { chosen_option_id: option.id }); await refresh(); }); }}>Choose this</button>}
          <button disabled={w.busy} onClick={() => setEditing(option.id)}>Edit</button>
          <button className="danger" onClick={() => document.getElementById(`remove-${option.id}`)?.querySelector('button')?.focus()}>Remove</button>
        </div>
          {editing === option.id && <OptionForm itemId={item.id} previous={option} history={storeHistory} onCancel={() => setEditing(null)} onSaved={refresh} />}
        </>}
      </motion.article>;
    })}
    {owner && <>
      <button type="button" className="primary" disabled={editing === 'new'} onClick={openAddStore}>Add a store</button>
      {editing === 'new' && <OptionForm ref={addStoreForm} itemId={item.id} history={storeHistory} onCancel={() => setEditing(null)} onSaved={addedStore} />}
    </>}
    {owner ? <FocusableDisclosure ref={details} className="edit-details" summary={() => <>
      <strong>Edit details</strong><span>{priorities[item.priority]} · Qty {item.quantity} · {statuses[item.status]}</span>
    </>}>
      <ItemForm item={item} refresh={refresh} onSaved={button => details.current?.reveal(button)} />
    </FocusableDisclosure> : <dl className="readonly">{[['Priority', priorities[item.priority]], ['Quantity', item.quantity], ['Notes', item.notes ?? '—'], ['Status', statuses[item.status]], ...(['ordered', 'arrived'].includes(item.status) ? [['Actual spent', item.actual_amount != null ? `${item.actual_currency} ${item.actual_amount.toFixed(2)}` : 'Not entered']] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {w.error && <FocusError message={w.error} />}
  </>;
  const dangerZone = owner && <section className="delete-item"><h2>Danger zone</h2>
      {options.map(option => <div key={option.id} id={`remove-${option.id}`}><span>{storeTitle(option)}</span>
        <ConfirmDelete label="store" buttonLabel="Remove" busy={w.busy} onDelete={() => { void w.run(async () => {
          await deleteOption(option.id); await refresh(); setEditing(null); deleted(storeTitle(option));
        }); }} /></div>)}
      <ConfirmDelete label="item" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteItem(item.id); await onDeleted(); }); }} />
    </section>;
  return <section className="item-detail">{deletion.feedback}<Link state={{ restoreKey: from?.key }} to={from?.pathname ?? (isOwner ? '/' : '/partner')}>← Back to list</Link>
    {chat && people ? <>
      <section className="chat-item-summary" aria-label="Wish summary">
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
      {owner && photoFeedback}
      <ItemTalk key={item.id} itemId={item.id} people={people} mode="chat" onDeleted={name => deletion.show(name)}>
        <Disclosure className="chat-item-details" initialOpen={location.hash === '#price'} summary={() => 'Details and stores'}>
          {detailContent}
          {dangerZone}
        </Disclosure>
      </ItemTalk>
    </> : <>
      {owner ? <ItemQuickEdit item={item} chosen={chosen} first={options[0]} history={storeHistory} refresh={refresh} afterHeading={detailPhoto} />
        : <><h1>{item.name}</h1>{detailPhoto}</>}
      {detailContent}
      {people ? <ItemTalk key={item.id} itemId={item.id} people={people} mode={owner ? 'edit' : 'partner'} onDeleted={name => deletion.show(name)}>
        {dangerZone}
      </ItemTalk> : dangerZone}
    </>}
  </section>;
}
function DetailRoute({ data, people, refresh, select, showDeparture, notify }: {
  data: NotebookData; people: SocialPeople; refresh: () => Promise<void>; select: (id: string) => void;
  notify: (text: string) => void;
  showDeparture: (wish: DepartingWish) => void;
}) {
  const { id } = useParams(); const navigate = useNavigate(); const location = useLocation(); const item = data.items.find(i => i.id === id); const list = data.lists.find(l => l.id === item?.list_id);
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!item || !list) return <p>Item not found. <Link to="/">Back to notebook</Link></p>;
  const options = data.options.filter(option => option.item_id === item.id);
  const photos = data.photos.filter(photo => photo.item_id === item.id);
  return <ItemDetail key={location.hash === '#price' ? `${item.id}:${location.key}` : item.id} item={item} list={list} options={options} storeHistory={data.options} photos={photos}
    owner={item.owner_id === people.me.user_id} people={people} refresh={refresh} onDeleted={async () => {
      await refresh();
      const index = data.items.filter(row => row.list_id === list.id && row.owner_id === item.owner_id).findIndex(row => row.id === item.id);
      showDeparture({ item, options, index, photo: photos.find(photo => photo.id === item.main_photo_id) ?? photos[0] });
      navigate('/');
      notify(item.name);
    }} />;
}
export function NotebookSkeleton({ pathname, table = false }: { pathname: string; table?: boolean }) {
  const detail = /^\/items\//i.test(pathname);
  const together = /^\/together\/?$/i.test(pathname);
  return <div aria-busy="true">
    <div className="notebook-skeleton" aria-hidden="true">
      <div className="skeleton-block skeleton-heading" />
      {detail ? <>
        <div className="skeleton-block skeleton-photo" />
        <div className="skeleton-block skeleton-panel" />
        <div className="skeleton-block skeleton-heading" />
        <div className="skeleton-block skeleton-panel" />
      </> : <>
        <div className={together ? 'together-budgets' : 'skeleton-budgets'}>
          <div className="skeleton-block skeleton-panel" />
          {together && <div className="skeleton-block skeleton-panel" />}
        </div>

        <div className="skeleton-block skeleton-toolbar" />
        <div className={table ? "skeleton-table" : "item-cards skeleton-cards"}>
          {[0, 1, 2, 3].map(index => <div key={index} className="skeleton-wish">
            <div className="skeleton-block skeleton-thumb" /><div className="skeleton-block skeleton-line" /><div className="skeleton-block skeleton-line" />
          </div>)}
        </div>
      </>}
    </div>
  </div>;
}
function WishEntry({ listId, userId, refresh, empty, onAdded }: Parameters<typeof QuickAdd>[0] & { empty: boolean }) {
  const { hash, key } = useLocation();
  const disclosure = useRef<DisclosureHandle>(null);
  const storageKey = `our-little-list:wish-entry:${userId}:${listId}`;
  const [initiallyOpen] = useState(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved === 'open' || saved === 'closed') return saved === 'open';
    } catch {
      // Use the list's default when session storage is unavailable.
    }
    return empty;
  });
  const expanded = useRef(initiallyOpen);
  function remember(expanded: boolean) {
    try {
      sessionStorage.setItem(storageKey, expanded ? 'open' : 'closed');
    } catch {
      // The form still works when session storage is unavailable.
    }
  }
  useEffect(() => {
    if (hash === '#quick-add') disclosure.current?.reveal();
  }, [hash, key]);
  return <FocusableDisclosure ref={disclosure} className="wish-entry" initialOpen={initiallyOpen} focusOnOpen={'[name="wish-name"]'}
    onExpandedChange={open => { expanded.current = open; remember(open); }} summary={open => open ? 'Close' : '+ Add a wish'}>
    <QuickAdd listId={listId} userId={userId} refresh={refresh} onAdded={id => {
      if (empty) remember(expanded.current);
      onAdded?.(id);
    }} />
  </FocusableDisclosure>;
}
export function Notebook() {
  const { state } = useAuth(); const userId = state.userId!; const partnerName = state.partner?.display_name ?? 'Partner'; const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const notice = useFeedback();
  const deletion = useDeletionNotice();
  const [addedId, setAddedId] = useState<string>();
  const storageKey = `our-little-list:activity:${userId}`;
  const [data, setData] = useState<NotebookData | null>(null), [error, setError] = useState(''), [selected, setSelected] = useState(() => readActivity(storageKey));
  const [departing, setDeparting] = useState<DepartingWish>();
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [slowLoad, setSlowLoad] = useState(false);
  const refreshRevision = useRef(0);
  const [signOutError, setSignOutError] = useState('');
  const [social, setSocial] = useState<SocialData>();
  const [socialError, setSocialError] = useState(false);
  const isOverview = /^\/(partner|together)\/?$/i.test(pathname);
  const showCollections = pathname === '/' || isOverview;
  useEffect(() => {
    if (!showCollections) return;
    let active = true;
    void loadSocial().then(loaded => {
      if (!active) return;
      setSocial(loaded);
      setSocialError(false);
    }).catch(() => {
      if (active) setSocialError(true);
    });
    return () => { active = false; };
  }, [showCollections, userId]);
  useEffect(() => {
    if (!departing || pathname !== '/') return;
    // Let Motion measure the pre-deletion layout before removing the visual copy.
    const frame = requestAnimationFrame(() => setDeparting(undefined));
    return () => cancelAnimationFrame(frame);
  }, [departing, pathname]);
  async function refresh() {
    refreshRevision.current++;
    const loaded = await loadNotebook();
    refreshRevision.current++;
    setData(loaded);
    setError('');
  }
  const hasData = data !== null;
  useEffect(() => {
    if (!hasData || typeof document === 'undefined') return;
    let active = true;
    let reading = false;
    function refreshWhenVisible() {
      if (document.visibilityState !== 'visible' || reading) return;
      reading = true;
      const revision = refreshRevision.current;
      void loadNotebook().then(loaded => {
        // A refresh after a write takes precedence over this background read.
        if (active && revision === refreshRevision.current) {
          setData(loaded);
          setError('');
        }
      }).catch(() => {}).finally(() => { reading = false; });
    }
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [hasData, userId]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const timeout = setTimeout(() => setSlowLoad(true), 10_000);
    void loadNotebook().then(loaded => {
      if (!active) return;
      setData(loaded);
      setError('');
    }).catch(error => {
      if (active) setError(errorMessage(error));
    }).finally(() => {
      clearTimeout(timeout);
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [userId, loadAttempt]);
  function retryLoad() {
    setSignOutError('');
    setSlowLoad(false);
    setLoadAttempt(n => n + 1);
  }
  function select(id: string) { setSelected(id); rememberActivity(storageKey, id); }
  const list = data?.lists.find(l => l.id === selected) ?? data?.lists[0];
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!data) return <><Routes><Route path="/partner" element={<h1>{partnerName}</h1>} /></Routes>
    {loading && <NotebookSkeleton pathname={pathname} table={readPreferences(`our-little-list:view:${userId}:${pathname.slice(1) || 'mine'}`).view === 'table'} />}
    {error ? <p role="alert">{error}</p> : <p className={slowLoad ? undefined : "visually-hidden"} role="status">{slowLoad ? 'This is taking longer than usual.' : 'Loading wishes…'}</p>}
    {(error || slowLoad) && <button onClick={retryLoad}>Try again</button>}
    {slowLoad && <button onClick={() => {
      setSignOutError('');
      void signOut('local').catch(() => setSignOutError('Could not log out. Try again.'));
    }}>Log in again</button>}
    {signOutError && <FocusError message={signOutError} />}
  </>;
  async function saved(id: string) { await refresh(); select(id); }
  const createActivity = async (id: string) => { await saved(id); navigate('/'); notice.show(); };
  if (!list) return <><RouteScroll />{notice.feedback}{deletion.feedback}{isOverview ? <p>No activity yet.</p> : <ActivityForm userId={userId} onSaved={createActivity} />}</>;
  const items = data.items.filter(i => i.list_id === list.id);
  const own = items.filter(i => i.owner_id === userId), partner = items.filter(i => i.owner_id !== userId);
  const departingMine = departing?.item.list_id === list.id && !own.some(item => item.id === departing.item.id)
    ? departing : undefined;
  const myBudget = data.budgets.find(b => b.list_id === list.id && b.user_id === userId), partnerBudget = data.budgets.find(b => b.list_id === list.id && b.user_id !== userId);
  const me = state.profile!;
  const partnerPerson = state.partner ?? {
    user_id: partner[0]?.owner_id ?? partnerBudget?.user_id ?? '',
    display_name: partnerName, animal: 'bear' as const, color: defaultColors.bear,
  };
  const people = { me, partner: partnerPerson };
  const collection = { options: data.options, photos: data.photos, list, social, people, from: { pathname, key: location.key } };
  const viewKey = (page: string) => `our-little-list:view:${userId}:${page}`;
  return <><RouteScroll />{notice.feedback}{deletion.feedback}{showCollections && <details key={pathname} className="activity-switch"><summary>{list.name} <u>Change</u></summary><div className="activity-bar">
      <label className="field"><span>Current activity</span><select value={list.id} onChange={e => {
        select(e.target.value);
        if (!isOverview) navigate('/');
      }}>{data.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <Link to="/settings">Activity settings</Link><Link to="/activities/new">New activity</Link>
    </div></details>}
    {showCollections && socialError && <p role="status">Could not load notes and reactions.</p>}
    <Routes>
      <Route path="/" element={<motion.div key="mine" initial={departingMine ? false : pageIn} animate={settled} transition={enter}><h1 className="visually-hidden">Mine</h1>
        <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} />
        <WishEntry empty={!own.length} onAdded={setAddedId} key={`${userId}:${list.id}`} listId={list.id} userId={userId} refresh={refresh} />
        <ItemCollection key={viewKey('mine')} storageKey={viewKey('mine')} {...collection} items={own}
          addedId={addedId} onRevealed={() => setAddedId(undefined)} guide emptyMessage="" departing={departingMine} />
      </motion.div>} />
      <Route path="/partner" element={<motion.div key="partner" initial={pageIn} animate={settled} transition={enter}><h1>{partnerName}</h1>
        <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} person={partnerPerson} readOnly />
        <ItemCollection key={viewKey('partner')} storageKey={viewKey('partner')} {...collection} items={partner}
          emptyMessage={`${partnerName} hasn't added anything yet.`} />
      </motion.div>} />
      <Route path="/together" element={<motion.div key="together" initial={pageIn} animate={settled} transition={enter}><h1>Together</h1>
        <div className="together-budgets">
          <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} person={me} />
          <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} person={partnerPerson} readOnly />
        </div>
        <ItemCollection key={viewKey('together')} storageKey={viewKey('together')} {...collection} items={items}
          owners={people} emptyMessage="Neither of you has added any wishes yet." />
      </motion.div>} />
      <Route path="/settings" element={<ActivityForm key={list.id} list={list} userId={userId} budget={myBudget} showForwarding={hasCnyItems(own, data.options) || myBudget?.forwarding_amount != null} onSaved={saved} onDeleted={async () => { await refresh(); navigate('/'); deletion.show(list.name); }} />} />
      <Route path="/activities/new" element={<ActivityForm hasActivities defaultFx={data.lists[0]?.fx_cny_per_usd} userId={userId} onSaved={createActivity} />} />
      <Route path="/items/:id" element={<DetailRoute data={data} people={people} refresh={refresh} select={select} showDeparture={setDeparting} notify={deletion.show} />} /><Route path="*" element={<p>Page not found. <Link to="/">Back to notebook</Link></p>} />
    </Routes></>;
}
