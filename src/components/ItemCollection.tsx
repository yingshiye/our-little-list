import { forwardRef, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { Link } from 'react-router-dom';
import { filterItems, sortItems, sortKeys, type ItemFilters, type SortDirection, type SortKey } from '../lib/listview';
import { hasPrice, optionCost } from '../lib/money';
import { readActivity as readStorage, rememberActivity as writeStorage } from '../lib/shopping';
import { latestFromOthers, reactionSummary, type SocialData } from '../lib/social';
import type { Item, List, Option, Photo, Profile } from '../lib/types';
import { card, enter, fadeIn, fadeOut, flip, layout, row, stagger, visible as opaque } from '../motion';
import { statuses, priorities, StatusTag } from './ItemLabels';
import { Icon } from './Feedback';
import { Avatar } from './Avatar';
import { RollingCount } from './MotionFeedback';
import type { SocialPeople } from './ItemTalk';
import { PhotoImage, PhotoLoadFeedback, usePhotoUrls } from './Photos';
import { ItemPrice } from './ItemPrice';
import { WishInitial } from './WishInitial';

const sortLabels: Record<SortKey, string> = {
  priority: 'Priority', price: 'Price', name: 'Name', status: 'Status', added: 'Added', updated: 'Last modified',
};
const priorityIcons = { must: '★', want: '♡', if_deal: '%' } satisfies Record<Item['priority'], string>;

type Preferences = { view: 'cards' | 'table'; sort: SortKey; direction: SortDirection };
const defaults: Preferences = { view: 'cards', sort: 'added', direction: 'desc' };
export function readPreferences(key: string): Preferences {
  const raw = readStorage(key);
  if (!raw) return defaults;
  try {
    const saved = JSON.parse(raw) as Preferences | null;
    if (saved && (saved.view === 'cards' || saved.view === 'table') && sortKeys.includes(saved.sort)
      && (saved.direction === 'asc' || saved.direction === 'desc')) return saved;
  } catch {
    // Ignore malformed saved preferences.
  }
  return defaults;
}

function toggle<Value>(values: readonly Value[], value: Value) {
  return values.includes(value) ? values.filter(current => current !== value) : [...values, value];
}

type CollectionOwner = Pick<Profile, 'user_id' | 'display_name' | 'animal' | 'color'>;
function OwnerBadge({ owner }: { owner: CollectionOwner }) {
  return <span className="item-owner" style={{ '--personal': owner.color } as CSSProperties}>
    <span aria-hidden="true"><Avatar animal={owner.animal} color={owner.color} size={24} /></span>
    <span className="item-owner-name">{owner.display_name}</span>
  </span>;
}

export type DepartingWish = { item: Item; options: Option[]; index: number; photo?: Photo };

type CollectionProps = {
  items: Item[];
  addedId?: string;
  onRevealed?: () => void;
  from?: { pathname: string; key: string };
  guide?: boolean;
  options: Option[];
  photos: Photo[];
  list: List;
  storageKey: string;
  emptyMessage: string;
  departing?: DepartingWish;
  owners?: { me: CollectionOwner; partner: CollectionOwner };
  social?: SocialData;
  people?: SocialPeople;
};

function notePreview(body: string) {
  const characters = Array.from(body.trim().replace(/\s+/g, ' '));
  return characters.length > 40 ? `${characters.slice(0, 39).join('')}…` : characters.join('');
}

function CollectionView({ startVisible, children }: { startVisible: boolean; children: (first: boolean) => ReactNode }) {
  const [first, setFirst] = useState(true);
  const present = useIsPresent();
  useEffect(() => { setFirst(false); }, []);
  return <motion.div className="collection-view" inert={!present}
    initial={startVisible ? false : fadeIn} animate={opaque} exit={fadeOut} transition={enter}>
    {children(first)}
  </motion.div>;
}

function TableScroll({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [canScroll, setCanScroll] = useState(false);
  useEffect(() => {
    const scroller = viewport.current;
    const table = scroller?.querySelector('table');
    if (!scroller || !table) return;
    const measure = () => setCanScroll(scroller.scrollWidth > scroller.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);
  return <div hidden={hidden}>
    {canScroll && <p className="table-scroll-hint hint">Scroll sideways for more</p>}
    <div ref={viewport} className="item-table-scroll" role="region" aria-label="Wishes table" tabIndex={0}>{children}</div>
  </div>;
}

const WishSlot = forwardRef<HTMLDivElement, { departing: boolean; startVisible: boolean; delay: number; children: ReactNode }>(
  function WishSlot({ departing, startVisible, delay, children }, ref) {
    const present = useIsPresent();
    return <motion.div ref={ref} className="wish-slot" inert={departing || !present} layout="position" transition={{ layout }}
      variants={card} initial={startVisible ? false : 'initial'} animate="visible" exit="exit" custom={delay}>
      {children}
    </motion.div>;
  },
);

export function ItemCollection({ items, options, photos, list, storageKey, emptyMessage, departing, owners, social, people, addedId, onRevealed, from, guide }: CollectionProps) {
  const [preferences, setPreferences] = useState(() => readPreferences(storageKey));
  const [filters, setFilters] = useState<ItemFilters>({});
  const [lastAdded, setLastAdded] = useState(addedId);
  if (lastAdded !== addedId) {
    setLastAdded(addedId);
    if (addedId) setFilters({});
  }
  const { view, sort, direction } = preferences;
  const rows = items.map(item => {
    const itemOptions = options.filter(option => option.item_id === item.id);
    const photo = photos.find(photo => photo.item_id === item.id && photo.id === item.main_photo_id)
      ?? photos.find(photo => photo.item_id === item.id);
    return displayRow(item, itemOptions, photo);
  });
  function displayRow(item: Item, itemOptions: Option[], photo?: Photo) {
    const chosen = itemOptions.find(option => option.id === item.chosen_option_id);
    const priceUsd = chosen && hasPrice(chosen) ? optionCost(chosen, item.quantity, list) : null;
    return { item, optionCount: itemOptions.length, photo, priceUsd, price: chosen && priceUsd !== null ? <ItemPrice option={chosen} quantity={item.quantity} priceUsd={priceUsd} list={list} /> : null };
  }
  // Keep the thumbnail paths independent of view, sort and filters.
  const photoLoad = usePhotoUrls(rows.flatMap(({ photo }) => photo ? [photo.path_thumb] : []));
  if (departing) rows.splice(departing.index, 0, displayRow(departing.item, departing.options, departing.photo));
  const visible = sortItems(filterItems(rows, filters), sort, direction);
  const visibleCount = visible.filter(({ item }) => item.id !== departing?.item.id).length;

  function changePreferences(changes: Partial<Preferences>) {
    const next = { ...preferences, ...changes };
    setPreferences(next);
    writeStorage(storageKey, JSON.stringify(next));
  }

  function thumbnail(photo: Photo | undefined, size: number, height = size) {
    const path = photo?.path_thumb;
    const url = path && photoLoad.urls.get(path);
    return <div className="item-thumb" aria-busy={path && photoLoad.loading ? true : undefined}>
      <PhotoImage key={`${path ?? ''}:${url ?? ''}`} path={path} url={url} urlPending={photoLoad.loading} name="" width={size} height={height} />
    </div>;
  }

  function priceLink(item: Item) {
    return <Link className="price-link" state={{ from }} to={`/shopping/items/${item.id}#price`}>Add a price</Link>;
  }
  function revealAdded(node: HTMLElement | null, id: string) {
    if (node && addedId === id && !node.dataset.added) {
      node.dataset.added = 'true';
      node.scrollIntoView({ block: 'nearest' });
      onRevealed?.();
    }
  }

  function ownerBadge(item: Item) {
    return owners && <OwnerBadge owner={item.owner_id === owners.me.user_id ? owners.me : owners.partner} />;
  }

  function cardSocial(itemId: string) {
    if (!social || !people) return null;
    const note = latestFromOthers(social.comments, itemId, people.me.user_id);
    const reactions = reactionSummary(social.reactions, itemId, people.me.user_id).filter(choice => choice.count > 0);
    return <>
      {note && <span className="card-note">
        <Avatar animal={people.partner.animal} color={people.partner.color} size={24} />
        <span>{notePreview(note.body)}</span>
      </span>}
      <AnimatePresence initial={false}>
        {reactions.length > 0 && <motion.span className="card-reactions"
          initial={fadeIn} animate={opaque} exit={fadeOut} transition={flip}>
          <AnimatePresence initial={false}>
            {reactions.map(({ emoji, symbol, count }) => <RollingCount key={emoji} symbol={symbol} count={count} />)}
          </AnimatePresence>
        </motion.span>}
      </AnimatePresence>
    </>;
  }

  return <section className="item-collection" aria-label="Wishes">
    <PhotoLoadFeedback {...photoLoad} />
    <div className="collection-toolbar">
      <div className="collection-views" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => changePreferences({ view: 'cards' })}>Cards</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => changePreferences({ view: 'table' })}>Table</button>
      </div>
      <details className="disclosure sort-filter"><summary>
        Sort and filter {items.length > 0 && <span className="collection-count">{visibleCount} of {items.length}</span>}
      </summary><div className="sort-filter-panel">
        <div className="collection-sort">
          <label><span className="visually-hidden">Sort by</span><select value={sort} onChange={e => {
            const sort = e.target.value as SortKey;
            changePreferences({ sort, direction: sort === 'added' || sort === 'updated' ? 'desc' : 'asc' });
          }}>{sortKeys.map(key => <option key={key} value={key}>{sortLabels[key]}</option>)}</select></label>
          <button type="button" className="sort-direction" aria-label={direction === 'asc' ? 'Sort ascending' : 'Sort descending'}
            aria-pressed={direction === 'asc'} onClick={() => changePreferences({ direction: direction === 'asc' ? 'desc' : 'asc' })}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d={direction === 'asc' ? 'M10 16V4M5 9l5-5 5 5' : 'M10 4v12M5 11l5 5 5-5'} />
            </svg>
          </button>
        </div>
        {items.length > 0 && <div className="collection-filters">
          <fieldset><legend>Status</legend>
            {(Object.keys(statuses) as Item['status'][]).map(status => <button type="button" key={status}
              aria-pressed={filters.statuses?.includes(status) ?? false}
              onClick={() => setFilters({ ...filters, statuses: toggle(filters.statuses ?? [], status) })}>{statuses[status]}</button>)}
          </fieldset>
          <fieldset><legend>Priority</legend>
            {(Object.keys(priorities) as Item['priority'][]).map(priority => <button type="button" key={priority}
              aria-pressed={filters.priorities?.includes(priority) ?? false}
              onClick={() => setFilters({ ...filters, priorities: toggle(filters.priorities ?? [], priority) })}>{priorities[priority]}</button>)}
          </fieldset>
          {owners && <fieldset><legend>Owner</legend>
            <button type="button" aria-pressed={!filters.ownerId} onClick={() => setFilters({ ...filters, ownerId: undefined })}>All</button>
            <button type="button" aria-pressed={filters.ownerId === owners.me.user_id} onClick={() => setFilters({ ...filters, ownerId: owners.me.user_id })}>Me</button>
            <button type="button" disabled={!owners.partner.user_id} aria-pressed={filters.ownerId === owners.partner.user_id} onClick={() => setFilters({ ...filters, ownerId: owners.partner.user_id })}>{owners.partner.display_name}</button>
          </fieldset>}
        </div>}
      </div></details>
    </div>
    <div className="collection-stage">
      <AnimatePresence mode="wait">
        <CollectionView key={view} startVisible={Boolean(departing)}>{first => view === 'cards' ? (
          <div className="item-cards">
            <AnimatePresence mode="popLayout">
              {visible.map(({ item, photo, price }, index) => (
                <WishSlot key={item.id} departing={item.id === departing?.item.id}
                  startVisible={first && Boolean(departing)} delay={first ? stagger(index) : 0}>
                  <article className="wish-card" ref={node => revealAdded(node, item.id)} title={item.name}
                    data-column={owners && (item.owner_id === owners.me.user_id ? 'me' : 'partner')}
                    style={owners && { '--who': (item.owner_id === owners.me.user_id ? owners.me : owners.partner).color } as CSSProperties}>
                    {photo ? thumbnail(photo, 400, 300) : <WishInitial id={item.id} name={item.name} />}
                    <div className="wish-card-copy">
                      <strong><Link className="wish-card-link" state={{ from }} to={`/shopping/items/${item.id}`}><span>{item.name}</span></Link></strong>
                      <div className="wish-card-price">{price ?? priceLink(item)}</div>
                      <div className="tags"><span className="tag-priority"><span aria-hidden="true">{priorityIcons[item.priority]} </span>{priorities[item.priority]}</span>{item.status !== 'want' && <StatusTag status={item.status} />}</div>
                      {ownerBadge(item)}
                      {cardSocial(item.id)}
                    </div>
                  </article>
                </WishSlot>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <TableScroll hidden={!visible.length}>
            <table className="item-table">
              <thead><tr>
                <th scope="col">Photo</th><th scope="col" className="item-name">Name</th><th scope="col">Priority</th>
                <th scope="col" className="item-store-count">Stores</th><th scope="col">Price</th><th scope="col">Status</th>
                {owners && <th scope="col">Owner</th>}
                <th scope="col" className="item-note-count" aria-label="Comments"><span aria-hidden="true">💬</span></th>
              </tr></thead>
              <tbody>
                <AnimatePresence>
                  {visible.map(({ item, photo, price, optionCount }, index) => (
                    <motion.tr ref={node => revealAdded(node, item.id)} key={item.id} inert={item.id === departing?.item.id} layout="position" transition={{ layout }}
                      variants={row} initial={first && departing ? false : 'initial'} animate="visible" exit="exit"
                      custom={first && visible.length <= 30 ? stagger(index) : 0} onClick={event => {
                        if (!(event.target instanceof Element) || event.target.closest('a') || window.getSelection()?.type === 'Range') return;
                        event.currentTarget.querySelector('.item-name a')?.dispatchEvent(new MouseEvent('click', event.nativeEvent));
                      }}>
                      <td>{thumbnail(photo, 48)}</td>
                      <td className="item-name"><Link title={item.name} state={{ from }} to={`/shopping/items/${item.id}`}><span>{item.name}</span></Link></td>
                      <td>{priorities[item.priority]}</td><td className="item-store-count">{optionCount}</td><td>{price ?? priceLink(item)}</td><td>{statuses[item.status]}</td>
                      {owners && <td>{ownerBadge(item)}</td>}
                      <td className="item-note-count">{social?.comments.filter(note => note.item_id === item.id).length || ''}</td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </TableScroll>
        )}</CollectionView>
      </AnimatePresence>
    </div>
    {!items.length ? <div className="collection-empty">{guide ? <ol className="wish-guide">
      <li><Icon kind="add" /><Link to="/shopping#quick-add">Add a wish</Link></li>
      <li><Icon kind="store" /><span><strong>Add where to buy</strong> · Save a link and a price.</span></li>
      <li><Icon kind="talk" /><span><strong>Talk about it</strong> · Leave a note or a reaction.</span></li>
    </ol> : <p>{emptyMessage}</p>}</div> : !visibleCount ? <div>
      <p>No wishes match these filters.</p>
      <button type="button" onClick={() => setFilters({})}>Clear filters</button>
    </div> : null}
  </section>;
}
