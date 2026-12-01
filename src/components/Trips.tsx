import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useOfflineTrips } from '../context/OfflineTripsContext';
import { formatUSD } from '../lib/money';
import { countTripEntries, deleteTrip, loadTrip, type TripData } from '../lib/trips-api';
import { formatTripDates, localDate, tripCountdown } from '../lib/trips';
import type { Trip, TripEntry } from '../lib/types';
import { Disclosure } from './Disclosure';
import { FocusError, useFeedback } from './Feedback';
import { RouteScroll } from './RouteScroll';
import { TripDialog, TripEntryForm, TripForm, useTripWrite } from './trips/TripForms';
import { TripStays, TripTimeline } from './trips/TripItinerary';

function useTripRead<T>(load: (() => Promise<T>) | undefined, errorLabel: string) {
  const { reportFailure } = useOfflineTrips();
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const revision = useRef(0);
  const reload = useCallback(async () => {
    if (!load) return;
    const request = ++revision.current;
    setError('');
    try {
      const loaded = await load();
      if (request === revision.current) setData(loaded);
    } catch (failure) {
      if (request === revision.current && !reportFailure(failure)) {
        setError(failure instanceof Error ? `${errorLabel} ${failure.message}` : errorLabel);
      }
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
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', whenVisible);
    };
  }, [reload]);

  function apply(update: (previous: T | undefined) => T | undefined) {
    revision.current++;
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

export function TripListPage({ userId }: { userId: string }) {
  const { feed, error, offline, reload, refreshOnOpen, apply, canWrite } = useOfflineTrips();
  useEffect(refreshOnOpen, [refreshOnOpen]);
  const data = feed?.trips;
  const today = useToday();
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  return <main className="paper trips-page">
    <RouteScroll />
    <Link className="trip-back" to="/">← Home</Link>
    <header className="trip-heading"><h1>Trips</h1>{!offline && <button className="primary" type="button" disabled={!data} onClick={() => { if (data && canWrite()) setCreating(true); }}>+ New trip</button>}</header>
    {!offline && <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Loading trips…" />}
    {data?.length === 0 && <p>No trips yet.</p>}
    {!!data?.length && <ul className="trip-list">
      {data.map(trip => <li key={trip.id}><Link to={`/trips/${trip.id}`}>
        <strong>{trip.name}</strong>
        <span>{formatTripDates(trip)}</span>
        <span>{tripCountdown(trip, today)}</span>
      </Link></li>)}
    </ul>}
    {creating && <TripForm userId={userId} onClose={() => setCreating(false)} onSaved={trip => {
      apply(trip.id, () => ({ trip, entries: [] }));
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
      <button type="button" onClick={onClose} disabled={action.busy}>Cancel</button>
      <button className="danger" type="button" disabled={disabled || action.busy}
        onClick={() => void action.run(onDelete)}>Confirm delete</button>
    </div>
  </TripDialog>;
}

function DeleteTripDialog({ trip, onClose, onDeleted }: {
  trip: Trip; onClose: () => void; onDeleted: () => void;
}) {
  const { offline, canWrite, action } = useTripWrite();
  const count = useCallback(() => countTripEntries(trip.id), [trip.id]);
  const { data, error, reload, apply } = useTripRead(offline ? undefined : count, 'Could not load the entry count.');
  const [countChanged, setCountChanged] = useState(false);
  return <DeleteDialog title="Delete trip?"
    message={<>
      {!offline && <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Counting entries…" />}
      {countChanged && <p role="status">The entry count changed. Confirm the updated count to continue.</p>}
      {data !== undefined && <p>Delete {trip.name} and its {data} {data === 1 ? 'entry' : 'entries'}, including any stays? This cannot be undone.</p>}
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
  | { type: 'entry'; trip: Trip; entry?: TripEntry; day?: number | null; stay?: boolean };

function TripPage({ id, userId }: { id: string; userId: string }) {
  const load = useCallback(() => loadTrip(id), [id]);
  const { feed, offline, error, reload, refreshOnOpen, apply, saved, shellReady } = useOfflineTrips();
  useEffect(refreshOnOpen, [refreshOnOpen]);
  const [editor, setEditor] = useState<TripEditor | null>(null);
  const today = useToday();
  const knownTrip = feed?.trips.find(trip => trip.id === id);
  const detail = feed?.details.find(row => row.trip.id === id);
  const archived = !detail && knownTrip && knownTrip.end_date < today;
  const history = useTripRead<TripData | null>(archived && !offline ? load : undefined, 'Could not load this trip.');
  const data = detail ?? (archived || offline ? history.data : feed && !knownTrip ? null : undefined);
  const navigate = useNavigate();
  const notice = useFeedback();
  const close = () => setEditor(null);

  function saveEntry(saved: TripEntry) {
    if (data) apply(id, (current = data) => ({
      ...current, entries: [...current.entries.filter(entry => entry.id !== saved.id), saved],
    }));
    close();
    notice.show();
  }

  function removeEntry(deleted: TripEntry) {
    if (data) apply(id, (current = data) => ({ ...current, entries: current.entries.filter(entry => entry.id !== deleted.id) }));
    close();
    notice.show(deleted.is_stay ? 'Stay deleted' : 'Entry deleted');
  }

  const trip = data?.trip;
  const onEdit = trip && !offline ? (entry: TripEntry) => setEditor({ type: 'entry', trip, entry }) : undefined;
  const savedForOffline = shellReady && saved?.data.some(row => row.trip.id === id);
  return <main className="paper trips-page">
    <div className="trip-back-links"><Link className="trip-back" to="/trips">← Trips</Link><Link className="trip-back" to="/">Home</Link></div>
    {!offline && <ReadStatus ready={data !== undefined} error={history.error || error} retry={history.error ? history.reload : reload} loading="Loading trip…" />}
    {!offline && data === null && <p>Trip not found. It may have been deleted.</p>}
    {data !== undefined && <RouteScroll />}
    {data && trip && <>
      <div className="trip-overview">
        <header className="trip-overview-heading">
          <h1>{trip.name}</h1>
          {!offline && <Disclosure className="trip-settings" instant summary={() => 'Trip settings'}>
            <div className="menu">
              <button type="button" onClick={() => setEditor({ type: 'trip', trip })}>Edit trip</button>
              <button className="danger" type="button" onClick={() => setEditor({ type: 'deleteTrip', trip })}>Delete trip</button>
            </div>
          </Disclosure>}
        </header>
        <p className="trip-overview-meta">{formatTripDates(trip)}{trip.budget_usd !== null && <> · Budget {formatUSD(trip.budget_usd)}</>}
          {!offline && trip.end_date >= today && <> · <span className="trip-offline-ready">{savedForOffline ? '✓ Offline ready' : 'Not saved for offline'}</span></>}
        </p>
        <TripStays trip={trip} entries={data.entries} today={today} onEdit={onEdit}
          onAdd={offline ? undefined : () => setEditor({ type: 'entry', trip, stay: true })} />
        {notice.feedback}
      </div>
      <TripTimeline trip={trip} entries={data.entries} today={today} onEdit={onEdit}
        onAdd={offline ? undefined : day => setEditor({ type: 'entry', trip, day })} />
    </>}
    {editor?.type === 'trip' && <TripForm trip={editor.trip} userId={userId} onClose={close} onSaved={saved => {
      if (data) apply(id, (current = data) => ({ ...current, trip: saved }));
      close();
      notice.show();
    }} />}
    {editor?.type === 'entry' && <TripEntryForm
      trip={trip ?? editor.trip} entry={editor.entry} day={editor.day} stay={editor.stay} userId={userId}
      onClose={close} onSaved={saveEntry} onDeleted={removeEntry} />}
    {editor?.type === 'deleteTrip' && <DeleteTripDialog trip={editor.trip} onClose={close} onDeleted={() => { apply(id, () => null); navigate('/trips', { replace: true }); }} />}
  </main>;
}

export function TripRoute({ userId }: { userId: string }) {
  const { id } = useParams();
  return <TripPage key={`${userId}:${id}`} id={id!} userId={userId} />;
}
