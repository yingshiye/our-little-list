import { useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { filterItems, sortItems, sortKeys, type ItemFilters, type SortDirection, type SortKey } from '../lib/listview';
import { formatUSD, hasPrice, optionCost } from '../lib/money';
import { readActivity as readStorage, rememberActivity as writeStorage } from '../lib/shopping';
import { latestFromOthers, reactionSummary, type SocialData } from '../lib/social';
import type { Item, List, Option, Photo, Profile } from '../lib/types';
import { Avatar } from './Avatar';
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

type CollectionProps = {
  items: Item[];
  options: Option[];
  photos: Photo[];
  list: List;
  storageKey: string;
  emptyMessage: string;
  owners?: { me: CollectionOwner; partner: CollectionOwner };
  social?: SocialData;
  people?: SocialPeople;
};

function notePreview(body: string) {
  const characters = Array.from(body.trim().replace(/\s+/g, ' '));
  return characters.length > 40 ? `${characters.slice(0, 39).join('')}…` : characters.join('');
}

export function ItemCollection({ items, options, photos, list, storageKey, emptyMessage, owners, social, people }: CollectionProps) {
  const [preferences, setPreferences] = useState(() => readPreferences(storageKey));
  const [filters, setFilters] = useState<ItemFilters>({});
  const { view, sort, direction } = preferences;
  const rows = items.map(item => {
    const itemOptions = options.filter(option => option.item_id === item.id);
    const chosen = itemOptions.find(option => option.id === item.chosen_option_id);
    const photo = photos.find(photo => photo.item_id === item.id && photo.id === item.main_photo_id)
      ?? photos.find(photo => photo.item_id === item.id);
    const priceUsd = chosen && hasPrice(chosen) ? optionCost(chosen, item.quantity, list) : null;
    return { item, optionCount: itemOptions.length, photo, priceUsd, price: chosenPrice(chosen, priceUsd) };
  });
  // Keep the thumbnail paths independent of view, sort and filters.
  const { urls } = usePhotoUrls(rows.flatMap(({ photo }) => photo ? [photo.path_thumb] : []));
  const visible = sortItems(filterItems(rows, filters), sort, direction);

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
      {reactions.length > 0 && <span className="card-reactions">
        {reactions.map(({ emoji, symbol, count }) => <span key={emoji}>{symbol} {count}</span>)}
      </span>}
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
      <p className="collection-count" role="status">{visible.length} of {items.length}</p>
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
    {!items.length ? <p>{emptyMessage}</p> : !visible.length ? <div>
      <p>No wishes match these filters.</p>
      <button type="button" onClick={() => setFilters({})}>Clear filters</button>
    </div> : view === 'cards' ? <div className="item-cards">
      {visible.map(({ item, photo, price }) => <Link className="wish-card" key={item.id} to={`/items/${item.id}`}>
        {thumbnail(photo, 400, 300)}
        <div className="wish-card-copy">
          <strong>{item.name}</strong>
          <span>{price}</span>
          <div className="tags"><span className="tag-priority"><span aria-hidden="true">{priorityIcons[item.priority]} </span>{priorities[item.priority]}</span><span className="tag-status">{statuses[item.status]}</span></div>
          {ownerBadge(item)}
          {cardSocial(item.id)}
        </div>
      </Link>)}
    </div> : <div className="item-table-scroll" role="region" aria-label="Wishes table" tabIndex={0}>
      <table className="item-table">
        <thead><tr>
          <th scope="col">Photo</th><th scope="col" className="item-name">Name</th><th scope="col">Priority</th>
          <th scope="col">Options</th><th scope="col">Price</th><th scope="col">Status</th>
          {owners && <th scope="col">Owner</th>}
          <th scope="col" className="item-note-count">Notes</th>
        </tr></thead>
        <tbody>
          {visible.map(({ item, photo, price, optionCount }) => <tr key={item.id}>
            <td>{thumbnail(photo, 48)}</td>
            <td className="item-name"><Link to={`/items/${item.id}`}>{item.name}</Link></td>
            <td>{priorities[item.priority]}</td><td>{optionCount}</td><td>{price}</td><td>{statuses[item.status]}</td>
            {owners && <td>{ownerBadge(item)}</td>}
            <td className="item-note-count">{social?.comments.filter(note => note.item_id === item.id).length || ''}</td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>;
}
