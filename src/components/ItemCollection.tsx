import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { Link } from 'react-router-dom';
import { filterItems, sortItems, sortKeys, type ItemFilters, type SortDirection, type SortKey } from '../lib/listview';
import { formatUSD, hasPrice, optionCost } from '../lib/money';
import { readActivity as readStorage, rememberActivity as writeStorage } from '../lib/shopping';
import { latestFromOthers, reactionSummary, type SocialData } from '../lib/social';
import type { Item, List, Option, Photo, Profile } from '../lib/types';
import { card, enter, fadeIn, fadeOut, flip, layout, row, stagger, visible as opaque } from '../motion';
import { Avatar } from './Avatar';
import { RollingCount } from './MotionFeedback';
import type { SocialPeople } from './ItemTalk';
import { PhotoImage, usePhotoUrls } from './Photos';

const sortLabels: Record<SortKey, string> = {
  priority: 'Priority', price: 'Price', name: 'Name', status: 'Status', added: 'Added', updated: 'Last modified',
};
const statuses = { want: 'Want', ordered: 'Ordered', arrived: 'Arrived', cancelled: 'Cancelled', returned: 'Returned' } satisfies Record<Item['status'], string>;
const priorities = { must: 'Must buy', want: 'Want', if_deal: 'If deal' } satisfies Record<Item['priority'], string>;
const priorityIcons = { must: '★', want: '♡', if_deal: '%' } satisfies Record<Item['priority'], string>;

type Preferences = { view: 'cards' | 'table'; sort: SortKey; direction: SortDirection };
const defaults: Preferences = { view: 'cards', sort: 'added', direction: 'desc' };
function readPreferences(key: string): Preferences {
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

function chosenPrice(chosen: Option | undefined, priceUsd: number | null) {
  if (!chosen) return 'Not chosen';
  if (priceUsd === null) return 'No price yet';
  return formatUSD(priceUsd) + (chosen.currency === 'CNY' ? ` (¥${chosen.price.toFixed(2)} each)` : '');
}

function toggle<Value>(values: readonly Value[], value: Value) {
  return values.includes(value) ? values.filter(current => current !== value) : [...values, value];
}

type CollectionOwner = Pick<Profile, 'user_id' | 'display_name' | 'animal' | 'color'>;
function OwnerBadge({ owner }: { owner: CollectionOwner }) {
  return <span className="item-owner" style={{ '--personal': owner.color } as CSSProperties}>
    <span aria-hidden="true"><Avatar animal={owner.animal} color={owner.color} size={24} /></span>
    <span>{owner.display_name}</span>
  </span>;
}

export type DepartingWish = { item: Item; options: Option[]; index: number; photo?: Photo };

type CollectionProps = {
  items: Item[];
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
  const viewRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setFirst(false); }, []);

  useLayoutEffect(() => {
    const content = viewRef.current;
    const stage = content?.parentElement;
    if (!content || !stage) return;

    if (!present) {
      // Hold the current height through exit, including an interrupted resize.
      const height = stage.getBoundingClientRect().height;
      delete stage.dataset.resizing;
      stage.style.height = `${height}px`;
      return;
    }
    if (!stage.style.height) return;

    let observer: ResizeObserver | undefined;
    let transition: Animation | undefined;
    let active = true;
    const resizeStage = () => {
      const height = `${content.getBoundingClientRect().height}px`;
      if (transition && stage.style.height === height) return;
      stage.dataset.resizing = '';
      stage.style.height = height;
      const animation = stage.getAnimations()[0];
      transition = animation;

      const restoreNaturalHeight = () => {
        if (!active || transition !== animation) return;
        active = false;
        observer?.disconnect();
        stage.style.removeProperty('height');
        delete stage.dataset.resizing;
      };
      if (animation) void animation.finished.then(restoreNaturalHeight, restoreNaturalHeight);
      else restoreNaturalHeight();
    };

    resizeStage();
    if (transition && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(resizeStage);
      observer.observe(content);
    }
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [present]);

  return <motion.div ref={viewRef} className="collection-view" inert={!present}
    initial={startVisible ? false : fadeIn} animate={opaque} exit={fadeOut} transition={enter}>
    {children(first)}
  </motion.div>;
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

export function ItemCollection({ items, options, photos, list, storageKey, emptyMessage, departing, owners, social, people }: CollectionProps) {
  const [preferences, setPreferences] = useState(() => readPreferences(storageKey));
  const [filters, setFilters] = useState<ItemFilters>({});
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
    return { item, optionCount: itemOptions.length, photo, priceUsd, price: chosenPrice(chosen, priceUsd) };
  }
  // Keep the thumbnail paths independent of view, sort and filters.
  const { urls } = usePhotoUrls(rows.flatMap(({ photo }) => photo ? [photo.path_thumb] : []));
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
    const url = path && urls.get(path);
    return <div className="item-thumb">
      <PhotoImage key={`${path ?? ''}:${url ?? ''}`} path={path} url={url} name="" width={size} height={height} />
    </div>;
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
    <div className="collection-toolbar">
      <div className="collection-views" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => changePreferences({ view: 'cards' })}>Cards</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => changePreferences({ view: 'table' })}>Table</button>
      </div>
      <div className="collection-sort">
        <label>Sort by <select value={sort} onChange={e => {
          const sort = e.target.value as SortKey;
          changePreferences({ sort, direction: sort === 'added' || sort === 'updated' ? 'desc' : 'asc' });
        }}>{sortKeys.map(key => <option key={key} value={key}>{sortLabels[key]}</option>)}</select></label>
        <button type="button" onClick={() => changePreferences({ direction: direction === 'asc' ? 'desc' : 'asc' })}>
          {direction === 'asc' ? '↑ Ascending' : '↓ Descending'}
        </button>
      </div>
      <p className="collection-count" role="status">{visibleCount} of {items.length}</p>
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
    <div className="collection-stage">
      <AnimatePresence mode="wait">
        <CollectionView key={view} startVisible={Boolean(departing)}>{first => view === 'cards' ? (
          <div className="item-cards">
            <AnimatePresence mode="popLayout">
              {visible.map(({ item, photo, price }, index) => (
                <WishSlot key={item.id} departing={item.id === departing?.item.id}
                  startVisible={first && Boolean(departing)} delay={first ? stagger(index) : 0}>
                  <Link className="wish-card" to={`/items/${item.id}`}>
                    {thumbnail(photo, 400, 300)}
                    <div className="wish-card-copy">
                      <strong>{item.name}</strong>
                      <span>{price}</span>
                      <div className="tags"><span className="tag-priority"><span aria-hidden="true">{priorityIcons[item.priority]} </span>{priorities[item.priority]}</span><span className="tag-status">{statuses[item.status]}</span></div>
                      {ownerBadge(item)}
                      {cardSocial(item.id)}
                    </div>
                  </Link>
                </WishSlot>
              ))}
            </AnimatePresence>
          </div>
        ) : (
          <div hidden={!visible.length} className="item-table-scroll" role="region" aria-label="Wishes table" tabIndex={0}>
            <table className="item-table">
              <thead><tr>
                <th scope="col">Photo</th><th scope="col" className="item-name">Name</th><th scope="col">Priority</th>
                <th scope="col">Options</th><th scope="col">Price</th><th scope="col">Status</th>
                {owners && <th scope="col">Owner</th>}
                <th scope="col" className="item-note-count">Notes</th>
              </tr></thead>
              <tbody>
                <AnimatePresence>
                  {visible.map(({ item, photo, price, optionCount }, index) => (
                    <motion.tr key={item.id} inert={item.id === departing?.item.id} layout="position" transition={{ layout }}
                      variants={row} initial={first && departing ? false : 'initial'} animate="visible" exit="exit"
                      custom={first && visible.length <= 30 ? stagger(index) : 0}>
                      <td>{thumbnail(photo, 48)}</td>
                      <td className="item-name"><Link to={`/items/${item.id}`}>{item.name}</Link></td>
                      <td>{priorities[item.priority]}</td><td>{optionCount}</td><td>{price}</td><td>{statuses[item.status]}</td>
                      {owners && <td>{ownerBadge(item)}</td>}
                      <td className="item-note-count">{social?.comments.filter(note => note.item_id === item.id).length || ''}</td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        )}</CollectionView>
      </AnimatePresence>
    </div>
    {!items.length ? <div className="collection-empty"><p>{emptyMessage}</p><Link to="/#quick-add">Catch a wish</Link></div> : !visibleCount ? <div>
      <p>No wishes match these filters.</p>
      <button type="button" onClick={() => setFilters({})}>Clear filters</button>
    </div> : null}
  </section>;
}
