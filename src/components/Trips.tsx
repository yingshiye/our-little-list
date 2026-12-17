import { useCallback, useEffect, useRef, useState } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useOfflineTrips } from '../context/OfflineTripsContext';
import { createTripPackingItem, createTripTodo, loadTripPartner, packingMigrationMessage, tickTripPackingItem, tickTripTodo } from '../lib/trip-lists-api';
import { emptyTripLists, setPackingCheck, tripCosts, upsertTripRow, type TripLists } from '../lib/trip-lists';
import { countTripItems, deleteTrip, loadTrip, type TripData } from '../lib/trips-api';
import { formatTripDates, localDate, tripCountdown, tripDayNumber, tripLength, tripStartStub } from '../lib/trips';
import type { Trip, TripEntry } from '../lib/types';
import { layout } from '../motion';
import { Disclosure } from './Disclosure';
import { FocusError, useFeedback } from './Feedback';
import { RouteScroll } from './RouteScroll';
import { twoPageQuery, useMediaQuery } from './screen';
import { readTripView, rememberTripView, tripViews, type TripView } from './trips/tripView';
import { TripDialog, TripEntryForm, TripForm, useTripWrite } from './trips/TripForms';
import { TripStays, TripTimeline } from './trips/TripItinerary';
import { TripBudget, TripCosts, TripListEditor, TripPacking, TripTodos, type ListEditor } from './trips/TripLists';

type ReadUpdate<T> = (previous: T | undefined) => T | undefined;

function useTripRead<T>(load: (() => Promise<T>) | undefined, errorLabel: string) {
  const { reportFailure } = useOfflineTrips();
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const revision = useRef(0);
  const pendingUpdates = useRef<ReadUpdate<T>[]>(undefined);
  const reload = useCallback(async () => {
    if (!load) return;
    const request = ++revision.current;
    const updates: ReadUpdate<T>[] = [];
    pendingUpdates.current = updates;
    setError('');
    try {
      const loaded = await load();
      if (request === revision.current) {
        const merged = updates.reduce<T | undefined>((data, update) => update(data), loaded);
        setData(() => merged);
      }
    } catch (failure) {
      if (request === revision.current && !reportFailure(failure)) {
        setError(failure instanceof Error ? `${errorLabel} ${failure.message}` : errorLabel);
      }
    } finally {
      if (pendingUpdates.current === updates) pendingUpdates.current = undefined;
    }
  }, [load, errorLabel, reportFailure]);

  useEffect(() => {
    function whenVisible() {
      if (document.visibilityState === 'visible') void reload();
    }
    void reload();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', whenVisible);
    return () => {
      revision.current++;
      pendingUpdates.current = undefined;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [reload]);

  function apply(update: ReadUpdate<T>, mergeWithRefresh = false) {
    if (mergeWithRefresh) pendingUpdates.current?.push(update);
    else {
      revision.current++;
      pendingUpdates.current = undefined;
    }
    setData(update);
    setError('');
  }
  return { data, error, reload, apply };
}

function useToday() {
  const [today, setToday] = useState(localDate);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function nextDay() {
      const now = new Date();
      setToday(localDate(now));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      clearTimeout(timer);
      timer = setTimeout(nextDay, midnight.getTime() - now.getTime());
    }
    nextDay();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', nextDay);
    return () => {
      clearTimeout(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', nextDay);
    };
  }, []);
  return today;
}

function ReadStatus({ ready, error, retry, loading }: {
  ready: boolean; error: string; retry: () => void; loading: string;
}) {
  if (error) return <div><p role="alert">{error}</p><button type="button" onClick={retry}>Try again</button></div>;
  if (!ready) return <p role="status">{loading}</p>;
  return null;
}

export function TripListPage({ userId, spaceId }: { userId: string; spaceId: string }) {
  const { feed, error, offline, reload, refreshOnOpen, apply, canWrite } = useOfflineTrips();
  useEffect(refreshOnOpen, [refreshOnOpen]);
  const data = feed?.trips;
  const today = useToday();
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  // Trips still ahead come first, soonest at the top; finished ones follow, most recent first.
  const upcoming = data?.filter(trip => trip.end_date >= today) ?? [];
  const ordered = [...upcoming, ...(data?.filter(trip => trip.end_date < today).reverse() ?? [])];
  const next = upcoming[0]?.id;
  return <main className="paper trips-page trips-index">
    <RouteScroll />
    <header className="trip-heading"><h1>Trips</h1>{!offline && <button className="primary" type="button" disabled={!data} onClick={() => { if (data && canWrite()) setCreating(true); }}>New trip</button>}</header>
    {!offline && <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Loading trips…" />}
    {data?.length === 0 && <p>No trips yet.</p>}
    {!!data?.length && <ul className="trip-list">
      {ordered.map(trip => <li key={trip.id}><Link className="ticket" to={`/trips/${trip.id}`} data-past={trip.end_date < today || undefined}>
        <span className="ticket-date" aria-hidden="true"><small>{tripStartStub(trip.start_date).month}</small><b>{tripStartStub(trip.start_date).day}</b></span>
        <span className="ticket-body">
          <strong>{trip.name}</strong>
          <span>{formatTripDates(trip)}</span>
          <span className={trip.id === next ? 'ticket-next' : undefined}>{tripCountdown(trip, today)}</span>
        </span>
      </Link></li>)}
    </ul>}
    {creating && <TripForm userId={userId} spaceId={spaceId} onClose={() => setCreating(false)} onSaved={trip => {
      apply(trip.id, () => ({ trip, entries: [], lists: emptyTripLists }));
      setCreating(false);
      navigate(`/trips/${trip.id}`);
    }} />}
  </main>;
}

function DeleteDialog({ title, message, action, disabled, onClose, onDelete }: {
  title: string; message: React.ReactNode; action: ReturnType<typeof useTripWrite>['action']; disabled?: boolean;
  onClose: () => void; onDelete: () => Promise<void>;
}) {
  return <TripDialog title={title} busy={action.busy} onClose={onClose}>
    {message}
    {action.error && <FocusError message={action.error} />}
    <div className="confirmation-actions">
      <button type="button" onClick={onClose} disabled={action.busy}>Keep it</button>
      <button className="danger" type="button" disabled={disabled || action.busy}
        onClick={() => void action.run(onDelete)}>Delete trip</button>
    </div>
  </TripDialog>;
}

function DeleteTripDialog({ trip, onClose, onDeleted }: {
  trip: Trip; onClose: () => void; onDeleted: () => void;
}) {
  const { offline, canWrite, action } = useTripWrite();
  const count = useCallback(() => countTripItems(trip.id), [trip.id]);
  const { data, error, reload, apply } = useTripRead(offline ? undefined : count, 'Could not load the item count.');
  const [countChanged, setCountChanged] = useState(false);
  return <DeleteDialog title="Delete trip?"
    message={<>
      {!offline && <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Counting trip items…" />}
      {countChanged && <p role="status">The item count changed. Confirm the updated count to continue.</p>}
      {data !== undefined && <p>Delete {trip.name} and its {data} {data === 1 ? 'item' : 'items'} across the itinerary, stays, lists, and expenses? This cannot be undone.</p>}
    </>}
    action={action} disabled={offline || data === undefined || Boolean(error)} onClose={onClose}
    onDelete={async () => {
      if (!canWrite()) throw new Error('No connection.');
      const currentCount = await count();
      if (!canWrite()) throw new Error('No connection.');
      if (currentCount !== data) {
        apply(() => currentCount);
        setCountChanged(true);
        return;
      }
      await deleteTrip(trip.id);
      onDeleted();
    }} />;
}

type TripEditor =
  | { type: 'trip' | 'deleteTrip'; trip: Trip }
  | { type: 'entry'; trip: Trip; entry?: TripEntry; day?: number | null; stay?: boolean }
  | { type: 'list'; list: ListEditor };

function TripTabs({ view, wide, onChange }: { view: TripView; wide: boolean; onChange: (view: TripView) => void }) {
  // With two pages the plan has its own, so only the lists need tabs.
  const keys = (Object.keys(tripViews) as TripView[]).filter(key => !wide || key !== 'plan');
  return <LayoutGroup><div className="trip-tabs" role="group" aria-label="Trip views">
    {keys.map(key => <button key={key} type="button" aria-pressed={view === key} onClick={() => onChange(key)}>
      <span className="tab-label">{tripViews[key]}</span>
      {view === key && <motion.span className="tab-underline" layoutId="trip-tab" transition={layout} aria-hidden="true" />}
    </button>)}
  </div></LayoutGroup>;
}

export function TripPage({ id, userId }: { id: string; userId: string }) {
  const load = useCallback(() => loadTrip(id), [id]);
  const { feed, offline, error, reload, refreshOnOpen, apply, saved, shellReady, canWrite } = useOfflineTrips();
  const { state: { partner, profile, spaceId } } = useAuth();
  useEffect(refreshOnOpen, [refreshOnOpen]);
  const [editor, setEditor] = useState<TripEditor | null>(null);
  const [chosenView, setView] = useState<TripView>(() => readTripView(id));
  const wide = useMediaQuery(twoPageQuery);
  const view: TripView = wide && chosenView === 'plan' ? 'todos' : chosenView;
  const showPlan = wide || view === 'plan';
  function changeView(next: TripView) {
    setView(next);
    rememberTripView(id, next);
  }
  const [costsOpen, setCostsOpen] = useState(false);
  const today = useToday();
  const knownTrip = feed?.trips.find(trip => trip.id === id);
  const detail = feed?.details.find(row => row.trip.id === id);
  const archived = Boolean(knownTrip && knownTrip.end_date < today);
  const history = useTripRead<TripData | null>(archived && !offline ? load : undefined, 'Could not load this trip.');
  const data = archived && history.data !== undefined ? history.data
    : detail ?? (offline ? history.data : feed && !knownTrip ? null : undefined);
  const findPartner = useCallback(() => loadTripPartner(userId, spaceId!), [userId, spaceId]);
  const partnerLookup = useTripRead(!partner && !offline && view !== 'plan' ? findPartner : undefined, 'Could not load your partner.');
  const people = {
    me: userId, partner: partner?.user_id ?? partnerLookup.data, partnerName: partner?.display_name || 'Partner',
    faces: { me: profile ?? undefined, partner: partner ?? undefined },
  };
  const navigate = useNavigate();
  const notice = useFeedback();
  const close = () => setEditor(null);

  function update(change: (current: TripData) => TripData, refresh = true) {
    if (!data) return;
    if (archived) history.apply(current => current === null ? null : change(current ?? data), !refresh);
    else apply(id, (current = data) => change(current), refresh);
  }

  function updateLists(change: (lists: TripLists) => TripLists, refresh = false) {
    update(current => current.lists ? { ...current, lists: change(current.lists) } : current, refresh);
  }

  function saveListRow(edit: ListEditor) {
    if (edit.kind === 'packing') {
      updateLists(lists => ({ ...lists, packing: upsertTripRow(lists.packing, edit.row) }), true);
      if (archived) void history.reload();
    } else updateLists(lists => {
      if (edit.kind === 'todos') {
        const current = lists.todos.find(row => row.id === edit.row.id);
        return { ...lists, todos: upsertTripRow(lists.todos, { ...edit.row, done: current?.done ?? edit.row.done }) };
      }
      return edit.row ? { ...lists, expenses: upsertTripRow(lists.expenses, edit.row) } : lists;
    });
    close();
  }

  function removeListRow(edit: ListEditor) {
    updateLists(lists => ({ ...lists, [edit.kind]: lists[edit.kind].filter(row => row.id !== edit.row?.id) }));
    close();
  }

  function saveEntry(saved: TripEntry) {
    update(current => ({ ...current, entries: upsertTripRow(current.entries, saved) }));
    close();
    notice.show();
  }

  function removeEntry(deleted: TripEntry) {
    update(current => ({ ...current, entries: current.entries.filter(entry => entry.id !== deleted.id) }));
    close();
    notice.show(deleted.is_stay ? 'Stay deleted' : 'Entry deleted');
  }

  const trip = data?.trip;
  const lists = data?.lists;
  const summary = showPlan && trip && lists ? tripCosts(data.entries, lists.expenses, trip.budget_usd) : undefined;
  const onEdit = trip && !offline ? (entry: TripEntry) => { if (canWrite()) setEditor({ type: 'entry', trip, entry }); } : undefined;
  const onAddExpense = !offline ? () => { if (canWrite()) setEditor({ type: 'list', list: { kind: 'expenses' } }); } : undefined;
  const savedForOffline = lists && shellReady && saved?.data.some(row => row.trip.id === id && row.lists);
  const today1 = trip ? tripDayNumber(trip, today) : 0;
  const addDay = trip && today1 >= 1 && today1 <= tripLength(trip) ? today1 : 1;
  return <main className="paper trips-page trip-detail" data-wide={wide || undefined}>
    <div className="trip-navigation">
      <div className="trip-back-links"><Link className="trip-back" to="/trips">← Trips</Link></div>
      {trip && !offline && <Disclosure className="trip-settings" instant summary={() => <>
        <span aria-hidden="true">Edit</span><span className="visually-hidden">Trip settings</span>
      </>}>
        <div className="menu">
          <button type="button" onClick={() => { if (canWrite()) setEditor({ type: 'trip', trip }); }}>Edit trip</button>
          <button className="danger" type="button" onClick={() => { if (canWrite()) setEditor({ type: 'deleteTrip', trip }); }}>Delete trip</button>
        </div>
      </Disclosure>}
    </div>
    {!offline && <ReadStatus ready={data !== undefined} error={history.error || error} retry={history.error ? history.reload : reload} loading="Loading trip…" />}
    {!offline && data === null && <p>Trip not found. It may have been deleted.</p>}
    {data !== undefined && <RouteScroll />}
    {data && trip && <>
      <div className="trip-overview">
        <header className="trip-overview-heading">
          <div className="trip-title">
            <h1>{trip.name}</h1>
            <p className="trip-overview-meta"><span>{formatTripDates(trip)}{offline && ', view only'}</span>
              {!offline && trip.end_date >= today && <span className="trip-offline-ready">{savedForOffline ? '✓ Offline ready' : 'Not saved for offline'}</span>}
            </p>
          </div>
          {summary && <TripBudget summary={summary} onCosts={() => setCostsOpen(true)} onAdd={onAddExpense} />}
        </header>
        {notice.feedback}
      </div>
      <TripTabs view={view} wide={wide} onChange={changeView} />
      <div className="trip-sheet">
      {!lists && (!offline || view !== 'plan') && (offline
        ? <p>These lists have yet to be saved on this device.</p>
        : <ReadStatus ready={false} error={packingMigrationMessage}
          retry={archived ? history.reload : reload} loading="" />)}
      {view !== 'plan' && partnerLookup.error && <ReadStatus ready={false} error={partnerLookup.error}
        retry={partnerLookup.reload} loading="" />}
      <section className="trip-plan" aria-label="Plan" hidden={!showPlan}>
        {!offline && !data.entries.length ? <div className="trip-blank">
          <h2>Nothing planned yet</h2>
          <p>Start with where you will sleep.</p>
          <button className="primary" type="button" onClick={() => { if (canWrite()) setEditor({ type: 'entry', trip, stay: true }); }}>Add a stay</button>
          <button type="button" onClick={() => { if (canWrite()) setEditor({ type: 'entry', trip, day: addDay }); }}>Add to a day</button>
        </div> : <>
          <TripStays trip={trip} entries={data.entries} today={today} onEdit={onEdit}
            onAdd={offline ? undefined : () => { if (canWrite()) setEditor({ type: 'entry', trip, stay: true }); }} />
          <TripTimeline trip={trip} entries={data.entries} today={today} onEdit={onEdit} active={showPlan}
            onAdd={offline ? undefined : day => { if (canWrite()) setEditor({ type: 'entry', trip, day }); }} />
        </>}
      </section>
      {lists && <>
        <section aria-label="To-do" hidden={view !== 'todos'}>
          <TripTodos rows={lists.todos} people={people} disabled={offline}
            onAdd={async name => {
              const saved = await createTripTodo(id, userId, name);
              updateLists(current => ({ ...current, todos: upsertTripRow(current.todos, saved) }));
            }}
            onTick={async (row, done) => {
              await tickTripTodo(row, done);
              updateLists(current => ({ ...current, todos: current.todos.map(todo => todo.id === row.id ? { ...todo, done } : todo) }));
            }}
            onEdit={row => { if (canWrite()) setEditor({ type: 'list', list: { kind: 'todos', row } }); }} />
        </section>
        <section aria-label="Packing" hidden={view !== 'packing'}>
          <TripPacking rows={lists.packing} people={people} disabled={offline}
            onAdd={async (name, bringers) => {
              const saved = await createTripPackingItem(id, name, bringers);
              updateLists(current => ({ ...current, packing: upsertTripRow(current.packing, saved) }));
            }}
            onTick={async (itemId, memberId, checked) => {
              await tickTripPackingItem(itemId, memberId, checked);
              updateLists(current => ({ ...current, packing: setPackingCheck(current.packing, itemId, memberId, checked) }));
            }}
            onEdit={row => { if (canWrite()) setEditor({ type: 'list', list: { kind: 'packing', row } }); }} />
        </section>
      </>}
      </div>
      {summary && costsOpen && !editor && <TripCosts summary={summary} onClose={() => setCostsOpen(false)}
        onAdd={onAddExpense} onEntry={onEdit}
        onExpense={offline ? undefined : row => { if (canWrite()) setEditor({ type: 'list', list: { kind: 'expenses', row } }); }} />}
    </>}
    {editor?.type === 'trip' && <TripForm trip={editor.trip} userId={userId} spaceId={spaceId!} onClose={close} onSaved={saved => {
      if (archived) history.apply(current => current ? { ...current, trip: saved } : current);
      if (data) apply(id, (current = data) => ({ ...current, trip: saved }));
      close();
      notice.show();
    }} />}
    {editor?.type === 'entry' && <TripEntryForm
      trip={trip ?? editor.trip} entry={editor.entry} day={editor.day} stay={editor.stay} userId={userId}
      onClose={close} onSaved={saveEntry} onDeleted={removeEntry} />}
    {editor?.type === 'deleteTrip' && <DeleteTripDialog trip={editor.trip} onClose={close} onDeleted={() => { apply(id, () => null); navigate('/trips', { replace: true }); }} />}
    {editor?.type === 'list' && <TripListEditor editor={editor.list} tripId={id} people={people}
      onClose={close} onSaved={saveListRow} onDeleted={removeListRow} />}
  </main>;
}

export function TripRoute({ userId }: { userId: string }) {
  const { id } = useParams();
  return <TripPage key={`${userId}:${id}`} id={id!} userId={userId} />;
}
