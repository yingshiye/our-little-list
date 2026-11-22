import { useEffect, useState, type CSSProperties } from 'react';
import { Link, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { budgetProgressWidths } from '../lib/listview';
import type { Budget, Item, List, Option, Photo, Profile } from '../lib/types';
import { budgetSummary, formatUSD, hasCnyItems, hasPrice, lowestOptions, optionCost } from '../lib/money';
import { deletePhoto, setMainPhoto, uploadPhoto } from '../lib/photos';
import { deleteItem, deleteOption, errorMessage, loadNotebook, readActivity, rememberActivity, saveItem, type NotebookData } from '../lib/shopping';
import { loadSocial, type SocialData } from '../lib/social';
import { safeUrl } from '../lib/stores';
import { Avatar, defaultColors } from './Avatar';
import { ItemCollection } from './ItemCollection';
import { ItemTalk, type SocialPeople } from './ItemTalk';
import { PhotoGallery, usePhotoUrls, type PhotoActions } from './Photos';
import { ActivityForm, ConfirmDelete, ItemForm, OptionForm, QuickAdd, useWrite } from './ShoppingForms';
export function BudgetPanel({ items, options, budget, list, person }: {
  items: Item[]; options: Option[]; budget?: Budget; list: List;
  person?: Pick<Profile, 'display_name' | 'animal' | 'color'>;
}) {
  const s = budgetSummary(items, options, budget, list);
  const amount = budget?.amount_usd ?? 0;
  const total = s.spent + s.expected;
  const over = total - amount;
  const { spentWidth, expectedWidth } = budgetProgressWidths(amount, s.spent, s.expected);
  return <section className="budget" style={person ? { '--personal': person.color } as CSSProperties : undefined}>
    <h2 className="budget-heading">{person ? <><Avatar animal={person.animal} color={person.color} size={36} /><span>{person.display_name}</span></> : 'Budget notes'}</h2>
    {amount > 0 && <>
      <div className={over > 0 ? 'budget-progress is-over' : 'budget-progress'} role="progressbar"
        aria-valuenow={Math.min(total, amount)} aria-valuemax={amount}
        aria-label={`Spent and planned ${formatUSD(total)} of ${formatUSD(amount)}`}>
        <span className="budget-spent" style={{ width: `${spentWidth}%` }} />
        <span className="budget-expected" style={{ width: `${expectedWidth}%` }} />
      </div>
      {over > 0 && <p className="budget-warning">Over by {formatUSD(over)}</p>}
    </>}
    {!budget && <p>No budget yet</p>}<dl className="summary-grid">{[
    ['Budget', budget ? formatUSD(budget.amount_usd) : 'No budget yet'], ['Spent (actual)', formatUSD(s.spent)], ['Still to spend', formatUSD(s.expected)], ['Remaining', budget ? formatUSD(s.remaining) : 'No budget yet'], ['If deal (separate)', formatUSD(s.ifDeal)], ['Not chosen', String(s.unchosen)], ['No price yet', String(s.unpriced)],
    ['Forwarding', budget?.forwarding_amount != null ? `${budget.forwarding_currency === 'CNY' ? '¥' : '$'}${budget.forwarding_amount.toFixed(2)} · ${budget.forwarding_paid ? 'Paid' : 'Estimated'} · ${formatUSD(s.forwarding)} included` : 'Not set'],
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>;
}
export function ItemDetail({ item, list, options, photos = [], owner, refresh, onDeleted, people }: { item: Item; list: List; options: Option[]; photos?: Photo[]; owner: boolean; refresh: () => Promise<void>; onDeleted: () => Promise<void>; people?: SocialPeople }) {
  const [editing, setEditing] = useState<string | null>(null); const w = useWrite();
  const [progress, setProgress] = useState('');
  const [photoErrors, setPhotoErrors] = useState<string[]>([]);
  const { urls } = usePhotoUrls(photos.map(photo => photo.path_thumb));

  function addPhotos(files: File[]) {
    void w.run(async () => {
      setPhotoErrors([]);
      let saved = false;
      try {
        for (const [index, file] of files.entries()) {
          setProgress(`Uploading ${index + 1} of ${files.length}…`);
          try {
            await uploadPhoto({ ownerId: item.owner_id, itemId: item.id, file });
            saved = true;
          } catch (error) {
            setPhotoErrors(errors => [...errors, `${file.name || 'Pasted photo'} — ${errorMessage(error)}`]);
          }
        }
        if (saved) await refresh();
      } finally {
        setProgress('');
      }
    });
  }

  useEffect(() => {
    if (!owner) return;
    function paste(event: ClipboardEvent) {
      const file = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith('image/'))
        ?? Array.from(event.clipboardData?.items ?? []).find(data => data.kind === 'file' && data.type.startsWith('image/'))?.getAsFile();
      if (!file || event.defaultPrevented) return;
      event.preventDefault();
      if (!w.busy) addPhotos([file]);
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  });

  const photoActions: PhotoActions | undefined = owner ? {
    busy: w.busy,
    add: addPhotos,
    remove: photo => { void w.run(async () => { await deletePhoto(photo); await refresh(); }); },
    makeMain: id => { void w.run(async () => { await setMainPhoto(item.id, id); await refresh(); }); },
  } : undefined;
  const lowest = lowestOptions(options, item.quantity, list);
  return <section><Link to={owner ? '/' : '/partner'}>← Back to list</Link><h1>{item.name}</h1>
    <section aria-label="Photos"><h2>Photos</h2>
      <PhotoGallery item={item} photos={photos} urls={urls} actions={photoActions} />
      {progress && <p role="status">{progress}</p>}
      {photoErrors.length > 0 && <ul className="photo-errors" role="alert">{photoErrors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    </section>
    {owner ? <ItemForm key={JSON.stringify([item.name, item.priority, item.quantity, item.coupon_code, item.deadline, item.notes, item.status, item.actual_amount, item.actual_currency])} item={item} refresh={refresh} /> : <dl className="readonly">{[['Priority', item.priority], ['Quantity', item.quantity], ['Coupon code', item.coupon_code ?? '—'], ['Deadline', item.deadline ?? '—'], ['Notes', item.notes ?? '—'], ['Status', item.status], ...(['ordered', 'arrived'].includes(item.status) ? [['Actual spent', item.actual_amount != null ? `${item.actual_currency} ${item.actual_amount.toFixed(2)}` : 'Not entered']] : [])].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {!item.chosen_option_id && <p className="tag">Not chosen</p>}<h2>Options</h2>{!options.length && <p>No options yet.</p>}
    {options.map(option => <article className="option-card" key={option.id}><h3>{option.variant || 'Option'} · {option.store || 'Store not entered'}</h3><div className="tags">{item.chosen_option_id === option.id && <span>Chosen</span>}{lowest.includes(option.id) && <span>Lowest</span>}</div>{hasPrice(option) ? <p>{option.currency === 'CNY' ? '¥' : '$'}{option.price.toFixed(2)} · {formatUSD(optionCost(option, item.quantity, list))} total for {item.quantity}</p> : <p className="tag">No price yet — add one so it counts toward your budget</p>}<p>{option.channel === 'online' ? 'Online' : 'In person'}{option.channel === 'in_person' && <><br />{option.address || 'Address not entered'}<br />{option.hours_note}</>}</p>
      <p>Tax: {option.currency === 'CNY' ? 'Not applied (CNY)' : `${option.tax_rate ?? list.default_tax_rate}%`}; store shipping: {option.shipping_currency ?? 'USD'} {(option.shipping_amount ?? 0).toFixed(2)} per order</p>
      {safeUrl(option.url) && <p><a href={safeUrl(option.url)} target="_blank" rel="noopener noreferrer">Open product link ↗</a></p>}{option.channel === 'in_person' && safeUrl(option.map_url) && <p><a href={safeUrl(option.map_url)} target="_blank" rel="noopener noreferrer">Open map ↗</a></p>}
      <p className="hint">Price checked: {new Date(option.price_checked_at).toLocaleString()}</p>{Date.now() - Date.parse(option.price_checked_at) > 2 * 86400000 && <p className="tag">Price may have changed</p>}
      {owner && <><div className="actions"><button disabled={w.busy || item.chosen_option_id === option.id} onClick={() => { void w.run(async () => { await saveItem(item.id, { chosen_option_id: option.id }); await refresh(); }); }}>Choose this</button><button disabled={w.busy} onClick={() => setEditing(option.id)}>Edit option</button><ConfirmDelete label="option" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteOption(option.id); setEditing(null); await refresh(); }); }} /></div>{editing === option.id && <OptionForm itemId={item.id} previous={option} onCancel={() => setEditing(null)} onSaved={async () => { await refresh(); setEditing(null); }} />}</>}
    </article>)}
    {owner && <><button onClick={() => setEditing('new')}>Add option</button>{editing === 'new' && <OptionForm itemId={item.id} onCancel={() => setEditing(null)} onSaved={async () => { await refresh(); setEditing(null); }} />}<div className="delete-item"><ConfirmDelete label="item" busy={w.busy} onDelete={() => { void w.run(async () => { await deleteItem(item.id); await onDeleted(); }); }} /></div></>}{w.error && <p role="alert">{w.error}</p>}
    {people && <ItemTalk key={item.id} itemId={item.id} people={people} />}
  </section>;
}
function DetailRoute({ data, people, refresh, select }: { data: NotebookData; people: SocialPeople; refresh: () => Promise<void>; select: (id: string) => void }) {
  const { id } = useParams(); const navigate = useNavigate(); const item = data.items.find(i => i.id === id); const list = data.lists.find(l => l.id === item?.list_id);
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!item || !list) return <p>Item not found. <Link to="/">Back to notebook</Link></p>;
  return <ItemDetail key={item.id} item={item} list={list} options={data.options.filter(o => o.item_id === item.id)} photos={data.photos.filter(photo => photo.item_id === item.id)} owner={item.owner_id === people.me.user_id} people={people} refresh={refresh} onDeleted={async () => { await refresh(); navigate('/'); }} />;
}
export function Notebook() {
  const { state } = useAuth(); const userId = state.userId!; const partnerName = state.partner?.display_name ?? 'Partner'; const navigate = useNavigate();
  const { pathname } = useLocation();
  const storageKey = `our-little-list:activity:${userId}`;
  const [data, setData] = useState<NotebookData | null>(null), [error, setError] = useState(''), [selected, setSelected] = useState(() => readActivity(storageKey));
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
  async function refresh() { const loaded = await loadNotebook(); setData(loaded); setError(''); }
  useEffect(() => { let active = true; void loadNotebook().then(d => { if (active) setData(d); }).catch(e => { if (active) setError(errorMessage(e)); }); return () => { active = false; }; }, [userId]);
  function select(id: string) { setSelected(id); rememberActivity(storageKey, id); }
  const list = data?.lists.find(l => l.id === selected) ?? data?.lists[0];
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!data) return <><Routes><Route path="/partner" element={<h1>{partnerName}</h1>} /></Routes>{error ? <><p role="alert">{error}</p><button onClick={() => { void refresh().catch(e => setError(errorMessage(e))); }}>Try again</button></> : <p role="status">Opening your wishes…</p>}</>;
  async function saved(id: string) { await refresh(); select(id); }
  const createActivity = async (id: string) => { await saved(id); navigate('/'); };
  if (!list) return isOverview ? <p>No activity yet.</p> : <ActivityForm userId={userId} onSaved={createActivity} />;
  const items = data.items.filter(i => i.list_id === list.id);
  const own = items.filter(i => i.owner_id === userId), partner = items.filter(i => i.owner_id !== userId);
  const myBudget = data.budgets.find(b => b.list_id === list.id && b.user_id === userId), partnerBudget = data.budgets.find(b => b.list_id === list.id && b.user_id !== userId);
  const me = state.profile!;
  const partnerPerson = state.partner ?? {
    user_id: partner[0]?.owner_id ?? partnerBudget?.user_id ?? '',
    display_name: partnerName, animal: 'bear' as const, color: defaultColors.bear,
  };
  const people = { me, partner: partnerPerson };
  const collection = { options: data.options, photos: data.photos, list, social, people };
  const viewKey = (page: string) => `our-little-list:view:${userId}:${page}`;
  return <><div className="activity-bar">
      <label className="field"><span>Current activity</span><select value={list.id} onChange={e => {
        select(e.target.value);
        if (!isOverview) navigate('/');
      }}>{data.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      {!isOverview && <><Link to="/settings">Activity settings</Link><Link to="/activities/new">New activity</Link></>}
    </div>
    {showCollections && socialError && <p role="status">Could not load notes and reactions.</p>}
    <Routes>
      <Route path="/" element={<><h1>Mine</h1>
        <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} />
        <QuickAdd key={list.id} listId={list.id} userId={userId} refresh={refresh} />
        <ItemCollection key={viewKey('mine')} storageKey={viewKey('mine')} {...collection} items={own}
          emptyMessage="Nothing here yet — catch your first wish above." />
      </>} />
      <Route path="/partner" element={<><h1>{partnerName}</h1>
        <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} />
        <ItemCollection key={viewKey('partner')} storageKey={viewKey('partner')} {...collection} items={partner}
          emptyMessage={`${partnerName} hasn't added anything yet.`} />
      </>} />
      <Route path="/together" element={<><h1>Together</h1>
        <div className="together-budgets">
          <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} person={me} />
          <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} person={partnerPerson} />
        </div>
        <ItemCollection key={viewKey('together')} storageKey={viewKey('together')} {...collection} items={items}
          owners={people} emptyMessage="Neither of you has added any wishes yet." />
      </>} />
      <Route path="/settings" element={<ActivityForm key={list.id} list={list} userId={userId} budget={myBudget} showForwarding={hasCnyItems(own, data.options) || myBudget?.forwarding_amount != null} onSaved={saved} onDeleted={async () => { await refresh(); navigate('/'); }} />} />
      <Route path="/activities/new" element={<ActivityForm hasActivities userId={userId} onSaved={createActivity} />} />
      <Route path="/items/:id" element={<DetailRoute data={data} people={people} refresh={refresh} select={select} />} /><Route path="*" element={<p>Page not found. <Link to="/">Back to notebook</Link></p>} />
    </Routes></>;
}
