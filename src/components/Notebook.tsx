import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { Budget, Item, List, Option, Photo } from '../lib/types';
import { budgetSummary, formatUSD, hasCnyItems, hasPrice, lowestOptions, optionCost } from '../lib/money';
import { deletePhoto, setMainPhoto, uploadPhoto } from '../lib/photos';
import { deleteItem, deleteOption, errorMessage, loadNotebook, readActivity, rememberActivity, saveItem, type NotebookData } from '../lib/shopping';
import { safeUrl } from '../lib/stores';
import { PhotoGallery, PhotoImage, usePhotoUrls, type PhotoActions } from './Photos';
import { ActivityForm, ConfirmDelete, ItemForm, OptionForm, QuickAdd, useWrite } from './ShoppingForms';
export function BudgetPanel({ items, options, budget, list }: { items: Item[]; options: Option[]; budget?: Budget; list: List }) {
  const s = budgetSummary(items, options, budget, list);
  return <section className="budget"><h2>Budget notes</h2>{!budget && <p>No budget yet</p>}<dl className="summary-grid">{[
    ['Budget', budget ? formatUSD(budget.amount_usd) : 'No budget yet'], ['Spent (actual)', formatUSD(s.spent)], ['Still to spend', formatUSD(s.expected)], ['Remaining', budget ? formatUSD(s.remaining) : 'No budget yet'], ['If deal (separate)', formatUSD(s.ifDeal)], ['Not chosen', String(s.unchosen)], ['No price yet', String(s.unpriced)],
    ['Forwarding', budget?.forwarding_amount != null ? `${budget.forwarding_currency === 'CNY' ? '¥' : '$'}${budget.forwarding_amount.toFixed(2)} · ${budget.forwarding_paid ? 'Paid' : 'Estimated'} · ${formatUSD(s.forwarding)} included` : 'Not set'],
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></section>;
}
export function ItemList({ items, options, photos, list }: { items: Item[]; options: Option[]; photos: Photo[]; list: List }) {
  const mainPhotos = items.map(item => photos.find(photo => photo.item_id === item.id && photo.id === item.main_photo_id)
    ?? photos.find(photo => photo.item_id === item.id));
  const { urls } = usePhotoUrls(mainPhotos.flatMap(photo => photo ? [photo.path_thumb] : []));
  return <div className="item-list">{!items.length && <p>No wishes yet.</p>}{items.map((item, index) => {
    const chosen = options.find(o => o.id === item.chosen_option_id && o.item_id === item.id);
    const photo = mainPhotos[index], url = photo && urls.get(photo.path_thumb);
    return <Link className="item-row" key={item.id} to={`/items/${item.id}`}>
      <div className="item-thumb"><PhotoImage key={`${photo?.path_thumb ?? ''}:${url ?? ''}`} path={photo?.path_thumb} url={url} name={item.name} width={64} height={64} /></div>
      <div className="item-row-copy">
        <strong>{item.name}</strong><div className="tags"><span>{item.priority}</span><span>{item.status}</span><span>{options.filter(o => o.item_id === item.id).length} options</span></div>
        {chosen && !hasPrice(chosen) ? <span className="tag">No price yet</span> : chosen ? <span>{formatUSD(optionCost(chosen, item.quantity, list))}{chosen.currency === 'CNY' && ` (¥${chosen.price.toFixed(2)} each)`}</span> : <span className="tag">Not chosen</span>}
      </div>
    </Link>;
  })}</div>;
}
export function ItemDetail({ item, list, options, photos = [], owner, refresh, onDeleted }: { item: Item; list: List; options: Option[]; photos?: Photo[]; owner: boolean; refresh: () => Promise<void>; onDeleted: () => Promise<void> }) {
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
  </section>;
}
function DetailRoute({ data, userId, refresh, select }: { data: NotebookData; userId: string; refresh: () => Promise<void>; select: (id: string) => void }) {
  const { id } = useParams(); const navigate = useNavigate(); const item = data.items.find(i => i.id === id); const list = data.lists.find(l => l.id === item?.list_id);
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!item || !list) return <p>Item not found. <Link to="/">Back to notebook</Link></p>;
  return <ItemDetail key={item.id} item={item} list={list} options={data.options.filter(o => o.item_id === item.id)} photos={data.photos.filter(photo => photo.item_id === item.id)} owner={item.owner_id === userId} refresh={refresh} onDeleted={async () => { await refresh(); navigate('/'); }} />;
}
export function Notebook() {
  const { state } = useAuth(); const userId = state.userId!; const partnerName = state.partner?.display_name ?? 'Partner'; const navigate = useNavigate();
  const storageKey = `our-little-list:activity:${userId}`;
  const [data, setData] = useState<NotebookData | null>(null), [error, setError] = useState(''), [selected, setSelected] = useState(() => readActivity(storageKey));
  async function refresh() { const loaded = await loadNotebook(); setData(loaded); setError(''); }
  useEffect(() => { let active = true; void loadNotebook().then(d => { if (active) setData(d); }).catch(e => { if (active) setError(errorMessage(e)); }); return () => { active = false; }; }, [userId]);
  function select(id: string) { setSelected(id); rememberActivity(storageKey, id); }
  const list = data?.lists.find(l => l.id === selected) ?? data?.lists[0];
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!data) return <><Routes><Route path="/partner" element={<h1>{partnerName}</h1>} /></Routes>{error ? <><p role="alert">{error}</p><button onClick={() => { void refresh().catch(e => setError(errorMessage(e))); }}>Try again</button></> : <p role="status">Opening your wishes…</p>}</>;
  async function saved(id: string) { await refresh(); select(id); }
  if (!list) return <ActivityForm userId={userId} onSaved={async id => { await saved(id); navigate('/'); }} />;
  const own = data.items.filter(i => i.list_id === list.id && i.owner_id === userId), partner = data.items.filter(i => i.list_id === list.id && i.owner_id !== userId);
  const myBudget = data.budgets.find(b => b.list_id === list.id && b.user_id === userId), partnerBudget = data.budgets.find(b => b.list_id === list.id && b.user_id !== userId);
  return <><div className="activity-bar"><label className="field"><span>Current activity</span><select value={list.id} onChange={e => { select(e.target.value); navigate('/'); }}>{data.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><Link to="/settings">Activity settings</Link><Link to="/activities/new">New activity</Link></div>
    <Routes><Route path="/" element={<><h1>Mine</h1><BudgetPanel items={own} options={data.options} budget={myBudget} list={list} /><QuickAdd key={list.id} listId={list.id} userId={userId} refresh={refresh} /><ItemList items={own} options={data.options} photos={data.photos} list={list} /></>} />
      <Route path="/partner" element={<><h1>{partnerName}</h1><BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} /><ItemList items={partner} options={data.options} photos={data.photos} list={list} /></>} />
      <Route path="/together" element={<><h1>Together</h1><p>Our plans, side by side. More in milestone 4.</p><h2>{state.profile!.display_name}</h2><BudgetPanel items={own} options={data.options} budget={myBudget} list={list} /><h2>{partnerName}</h2><BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} /></>} />
      <Route path="/settings" element={<ActivityForm key={list.id} list={list} userId={userId} budget={myBudget} showForwarding={hasCnyItems(own, data.options) || myBudget?.forwarding_amount != null} onSaved={saved} onDeleted={async () => { await refresh(); navigate('/'); }} />} />
      <Route path="/activities/new" element={<ActivityForm userId={userId} onSaved={async id => { await saved(id); navigate('/'); }} />} />
      <Route path="/items/:id" element={<DetailRoute data={data} userId={userId} refresh={refresh} select={select} />} /><Route path="*" element={<p>Page not found. <Link to="/">Back to notebook</Link></p>} />
    </Routes></>;
}
