import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import { Link, Route, Routes, useInRouterContext, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { signOut } from '../lib/account';
import { budgetProgressWidths } from '../lib/listview';
import type { Budget, Item, List, Option, Profile } from '../lib/types';
import { budgetSummary, formatUSD, hasCnyItems } from '../lib/money';
import { errorMessage, loadNotebook, readActivity, rememberActivity, type NotebookData } from '../lib/shopping';
import { loadSocial, type SocialData } from '../lib/social';
import { enter, pageIn, settled } from '../motion';
import { Avatar, defaultColors } from './Avatar';
import { ItemCollection, readPreferences, type DepartingWish } from './ItemCollection';
import type { SocialPeople } from './ItemTalk';
import { ActivityForm, QuickAdd } from './ShoppingForms';
import { FocusError, Icon, useFeedback } from './Feedback';
import { Disclosure } from './Disclosure';
import { FocusableDisclosure, type DisclosureHandle } from './FocusableDisclosure';
import { useDeletionNotice } from './DeletionNotice';
import { RouteScroll } from './RouteScroll';
import { LazyPageError, slowLoadDelay, useSlowLoad } from './Loading';

const ItemDetail = lazy(() => import('./ItemDetail').then(module => ({ default: module.ItemDetail })));

function DetailFallback() {
  const { pathname } = useLocation();
  const slow = useSlowLoad(true);
  return <>
    <RouteScroll />
    <NotebookSkeleton pathname={pathname} />
    <p role="status">{slow ? 'This is taking longer than usual.' : 'Loading wish details…'}</p>
    {slow && <button onClick={() => window.location.reload()}>Try again</button>}
  </>;
}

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
    const to = `/shopping/items/${item.id}#price`;
    const text = <><Icon kind="flag" />{count} {label}</>;
    return <div>{routed ? <BudgetLink to={to}>{text}</BudgetLink> : <a href={to}>{text}</a>}</div>;
  }
  return <section className="budget" style={person ? { '--personal': person.color } as CSSProperties : undefined}>
    <h2 className="budget-heading">{person ? <><Avatar animal={person.animal} color={person.color} size={36} /><span>{person.display_name}</span></> : 'My budget'}</h2>
    {budget ? <p className="budget-main"><strong className={s.remaining < 0 ? 'budget-warning' : undefined}>{s.remaining < 0 ? `Over by ${formatUSD(-s.remaining)}` : `${formatUSD(s.remaining)} left`}</strong> of {formatUSD(amount)}</p>
      : readOnly ? <p>{person?.display_name} hasn’t set a budget yet.</p> : routed ? <Link to="/shopping/settings">Set your budget</Link> : <a href="/shopping/settings">Set your budget</a>}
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
function DetailRoute({ data, people, refresh, select, showDeparture, notify }: {
  data: NotebookData; people: SocialPeople; refresh: () => Promise<void>; select: (id: string) => void;
  notify: (text: string) => void;
  showDeparture: (wish: DepartingWish) => void;
}) {
  const { id } = useParams(); const navigate = useNavigate(); const location = useLocation(); const item = data.items.find(i => i.id === id); const list = data.lists.find(l => l.id === item?.list_id);
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!item || !list) return <><RouteScroll /><p>Item not found. <Link to="/shopping">Back to notebook</Link></p></>;
  const options = data.options.filter(option => option.item_id === item.id);
  const photos = data.photos.filter(photo => photo.item_id === item.id);
  return <LazyPageError key={item.id}><Suspense fallback={<DetailFallback />}><RouteScroll /><ItemDetail key={location.hash === '#price' ? `${item.id}:${location.key}` : item.id} item={item} list={list} options={options} storeHistory={data.options} photos={photos}
    owner={item.owner_id === people.me.user_id} people={people} refresh={refresh} onDeleted={async () => {
      await refresh();
      const index = data.items.filter(row => row.list_id === list.id && row.owner_id === item.owner_id).findIndex(row => row.id === item.id);
      showDeparture({ item, options, index, photo: photos.find(photo => photo.id === item.main_photo_id) ?? photos[0] });
      navigate('/shopping');
      notify(item.name);
    }} /></Suspense></LazyPageError>;
}
export function NotebookSkeleton({ pathname, table = false }: { pathname: string; table?: boolean }) {
  const detail = /^\/shopping\/items\//i.test(pathname);
  const together = /^\/shopping\/together\/?$/i.test(pathname);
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
  const [socialAttempt, setSocialAttempt] = useState(0);
  const isMine = /^\/shopping\/?$/i.test(pathname);
  const isDetail = /^\/shopping\/items\/[^/]+\/?$/i.test(pathname);
  const isOverview = /^\/shopping\/(partner|together)\/?$/i.test(pathname);
  const showCollections = isMine || isOverview;
  const socialPending = showCollections && Boolean(data?.lists.length) && !social && !socialError;
  const slowSocial = useSlowLoad(socialPending, socialAttempt);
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
  }, [showCollections, userId, socialAttempt]);
  useEffect(() => {
    if (!departing || !isMine) return;
    // Let Motion measure the pre-deletion layout before removing the visual copy.
    const frame = requestAnimationFrame(() => setDeparting(undefined));
    return () => cancelAnimationFrame(frame);
  }, [departing, isMine]);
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
    setError('');
    const timeout = setTimeout(() => setSlowLoad(true), slowLoadDelay);
    void loadNotebook().then(loaded => {
      if (!active) return;
      setData(loaded);
      setError('');
    }).catch(error => {
      if (active) setError(`Could not load your wishes. ${errorMessage(error)}`);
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
    setError('');
    setLoading(true);
    setSlowLoad(false);
    setLoadAttempt(n => n + 1);
  }
  function select(id: string) { setSelected(id); rememberActivity(storageKey, id); }
  const list = data?.lists.find(l => l.id === selected) ?? data?.lists[0];
  useEffect(() => { if (list) select(list.id); }, [list?.id]);
  if (!data) return <>{/^\/shopping\/partner\/?$/i.test(pathname) && <h1>{partnerName}</h1>}
    {loading && <NotebookSkeleton pathname={pathname} table={readPreferences(`our-little-list:view:${userId}:${pathname.split('/')[2]?.toLowerCase() || 'mine'}`).view === 'table'} />}
    {error ? <p role="alert">{error}</p> : <p className={slowLoad ? undefined : "visually-hidden"} role="status">{slowLoad ? 'This is taking longer than usual.' : 'Loading wishes…'}</p>}
    {(error || slowLoad) && <button onClick={retryLoad}>Try again</button>}
    {loading && slowLoad && <button onClick={() => {
      setSignOutError('');
      void signOut('local').catch(() => setSignOutError('Could not log out. Try again.'));
    }}>Log in again</button>}
    {signOutError && <FocusError message={signOutError} />}
  </>;
  async function saved(id: string) { await refresh(); select(id); }
  const createActivity = async (id: string) => { await saved(id); navigate('/shopping'); notice.show(); };
  if (!list && isDetail) return <><RouteScroll /><p>Item not found. <Link to="/shopping">Back to notebook</Link></p></>;
  if (!list) return <><RouteScroll />{notice.feedback}{deletion.feedback}{isOverview ? <p>No activity yet.</p> : <ActivityForm activities={data.lists} userId={userId} onSaved={createActivity} />}</>;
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
  return <>{!isDetail && <RouteScroll />}{notice.feedback}{deletion.feedback}{showCollections && <details key={pathname} className="disclosure activity-switch"><summary>{list.name} <u>Change</u></summary><div className="activity-bar">
      <label className="field"><span>Current activity</span><select value={list.id} onChange={e => {
        select(e.target.value);
        if (!isOverview) navigate('/shopping');
      }}>{data.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <Link to="/shopping/settings">Activity settings</Link><Link to="/shopping/activities/new">New activity</Link>
    </div></details>}
    {showCollections && (socialError || slowSocial) && <>
      <p role="status">{socialError ? 'Could not load notes and reactions.' : 'Notes and reactions are taking longer than usual.'}</p>
      <button type="button" onClick={() => { setSocialError(false); setSocialAttempt(n => n + 1); }}>Try again</button>
    </>}
    <Routes>
      <Route index element={<motion.div key="mine" initial={departingMine ? false : pageIn} animate={settled} transition={enter}><h1 className="visually-hidden">Mine</h1>
        <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} />
        <WishEntry empty={!own.length} onAdded={setAddedId} key={`${userId}:${list.id}`} listId={list.id} userId={userId} refresh={refresh} />
        <ItemCollection key={viewKey('mine')} storageKey={viewKey('mine')} {...collection} items={own}
          addedId={addedId} onRevealed={() => setAddedId(undefined)} guide emptyMessage="" departing={departingMine} />
      </motion.div>} />
      <Route path="partner" element={<motion.div key="partner" initial={pageIn} animate={settled} transition={enter}><h1>{partnerName}</h1>
        <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} person={partnerPerson} readOnly />
        <ItemCollection key={viewKey('partner')} storageKey={viewKey('partner')} {...collection} items={partner}
          emptyMessage={`${partnerName} hasn't added anything yet.`} />
      </motion.div>} />
      <Route path="together" element={<motion.div key="together" initial={pageIn} animate={settled} transition={enter}><h1>Together</h1>
        <div className="together-budgets">
          <BudgetPanel items={own} options={data.options} budget={myBudget} list={list} person={me} />
          <BudgetPanel items={partner} options={data.options} budget={partnerBudget} list={list} person={partnerPerson} readOnly />
        </div>
        <ItemCollection key={viewKey('together')} storageKey={viewKey('together')} {...collection} items={items}
          owners={people} emptyMessage="Neither of you has added any wishes yet." />
      </motion.div>} />
      <Route path="settings" element={<ActivityForm key={list.id} list={list} activities={data.lists} userId={userId} budget={myBudget} showForwarding={hasCnyItems(own, data.options) || myBudget?.forwarding_amount != null} onSaved={saved} onDeleted={async () => { await refresh(); navigate('/shopping'); deletion.show(list.name); }} />} />
      <Route path="activities/new" element={<ActivityForm activities={data.lists} defaultFx={data.lists[0]?.fx_cny_per_usd} userId={userId} onSaved={createActivity} />} />
      <Route path="items/:id" element={<DetailRoute data={data} people={people} refresh={refresh} select={select} showDeparture={setDeparting} notify={deletion.show} />} /><Route path="*" element={<p>Page not found. <Link to="/shopping">Back to notebook</Link></p>} />
    </Routes></>;
}
