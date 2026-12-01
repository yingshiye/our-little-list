import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatUSD } from '../lib/money';
import { countTripEntries, deleteTrip, deleteTripEntry, loadTrip, loadTrips, type TripData } from '../lib/trips-api';
import { formatTripDates, localDate, tripCountdown } from '../lib/trips';
import type { Trip, TripEntry } from '../lib/types';
import { Disclosure } from './Disclosure';
import { FocusError, useFeedback } from './Feedback';
import { RouteScroll } from './RouteScroll';
import { useWrite } from './ShoppingForms';
import { TripDialog, TripEntryForm, TripForm } from './trips/TripForms';
import { TripStays, TripTimeline } from './trips/TripItinerary';

function useTripRead<T>(load: () => Promise<T>, errorLabel: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const revision = useRef(0);
  const reload = useCallback(async () => {
    const request = ++revision.current;
    setError('');
    try {
      const loaded = await load();
      if (request === revision.current) setData(loaded);
    } catch (failure) {
      if (request === revision.current) {
        setError(failure instanceof Error ? `${errorLabel} ${failure.message}` : errorLabel);
      }
    }
  }, [load, errorLabel]);

  useEffect(() => {
    function whenVisible() {
      if (document.visibilityState === 'visible') void reload();
    }
    void reload();
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      revision.current++;
      document.removeEventListener('visibilitychange', whenVisible);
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
    document.addEventListener('visibilitychange', nextDay);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', nextDay);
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
  const { data, error, reload } = useTripRead(loadTrips, 'Could not load trips.');
  const today = useToday();
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  return <main className="paper trips-page">
    <RouteScroll />
    <Link className="trip-back" to="/">← Home</Link>
    <header className="trip-heading"><h1>Trips</h1><button className="primary" type="button" onClick={() => setCreating(true)}>+ New trip</button></header>
    <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Loading trips…" />
    {data?.length === 0 && <p>No trips yet.</p>}
    {!!data?.length && <ul className="trip-list">
      {data.map(trip => <li key={trip.id}><Link to={`/trips/${trip.id}`}>
        <strong>{trip.name}</strong>
        <span>{formatTripDates(trip)}</span>
        <span>{tripCountdown(trip, today)}</span>
      </Link></li>)}
    </ul>}
    {creating && <TripForm userId={userId} onClose={() => setCreating(false)} onSaved={trip => {
      navigate(`/trips/${trip.id}`);
    }} />}
  </main>;
}

function DeleteDialog({ title, message, action, disabled, onClose, onDelete }: {
  title: string; message: React.ReactNode; action: ReturnType<typeof useWrite>; disabled?: boolean;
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
  const count = useCallback(() => countTripEntries(trip.id), [trip.id]);
  const { data, error, reload, apply } = useTripRead(count, 'Could not load the entry count.');
  const [countChanged, setCountChanged] = useState(false);
  const action = useWrite();
  return <DeleteDialog title="Delete trip?"
    message={<>
      <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Counting entries…" />
      {countChanged && <p role="status">The entry count changed. Confirm the updated count to continue.</p>}
      {data !== undefined && <p>Delete {trip.name} and its {data} {data === 1 ? 'entry' : 'entries'}, including any stays? This cannot be undone.</p>}
    </>}
    action={action} disabled={data === undefined || Boolean(error)} onClose={onClose}
    onDelete={async () => {
      const currentCount = await count();
      if (currentCount !== data) {
        apply(() => currentCount);
        setCountChanged(true);
        return;
      }
      await deleteTrip(trip.id);
      onDeleted();
    }} />;
}

function DeleteEntryDialog({ entry, onClose, onDeleted }: {
  entry: TripEntry; onClose: () => void; onDeleted: () => void;
}) {
  const action = useWrite();
  return <DeleteDialog title={entry.is_stay ? 'Delete stay?' : 'Delete entry?'}
    message={<p>Delete {entry.title}? This cannot be undone.</p>} action={action} onClose={onClose}
    onDelete={async () => {
      await deleteTripEntry(entry.trip_id, entry.id);
      onDeleted();
    }} />;
}

type TripEditor =
  | { type: 'trip' | 'deleteTrip'; trip: Trip }
  | { type: 'entry'; trip: Trip; entry?: TripEntry; day?: number | null; stay?: boolean }
  | { type: 'deleteEntry'; entry: TripEntry };

function TripPage({ id, userId }: { id: string; userId: string }) {
  const load = useCallback(() => loadTrip(id), [id]);
  const { data, error, reload, apply } = useTripRead<TripData | null>(load, 'Could not load this trip.');
  const [editor, setEditor] = useState<TripEditor | null>(null);
  const today = useToday();
  const navigate = useNavigate();
  const notice = useFeedback();
  const close = () => setEditor(null);

  function saveEntry(saved: TripEntry) {
    apply(previous => previous && {
      ...previous,
      entries: [...previous.entries.filter(entry => entry.id !== saved.id), saved],
    });
    close();
    notice.show();
  }

  function removeEntry(deleted: TripEntry) {
    apply(previous => previous && { ...previous, entries: previous.entries.filter(entry => entry.id !== deleted.id) });
    close();
    notice.show(deleted.is_stay ? 'Stay deleted' : 'Entry deleted');
  }

  const trip = data?.trip;
  const actions = trip && {
    onEdit: (entry: TripEntry) => setEditor({ type: 'entry', trip, entry }),
    onDelete: (entry: TripEntry) => setEditor({ type: 'deleteEntry', entry }),
  };
  return <main className="paper trips-page">
    <div className="trip-back-links"><Link className="trip-back" to="/trips">← Trips</Link><Link className="trip-back" to="/">Home</Link></div>
    <ReadStatus ready={data !== undefined} error={error} retry={reload} loading="Loading trip…" />
    {data === null && <p>Trip not found. It may have been deleted.</p>}
    {data !== undefined && <RouteScroll />}
    {data && trip && actions && <>
      <div className="trip-overview">
        <header className="trip-overview-heading">
          <h1>{trip.name}</h1>
          <Disclosure className="trip-settings" instant summary={() => 'Trip settings'}>
            <div className="menu">
              <button type="button" onClick={() => setEditor({ type: 'trip', trip })}>Edit trip</button>
              <button className="danger" type="button" onClick={() => setEditor({ type: 'deleteTrip', trip })}>Delete trip</button>
            </div>
          </Disclosure>
        </header>
        <p className="trip-overview-meta">{formatTripDates(trip)}{trip.budget_usd !== null && <> · Budget {formatUSD(trip.budget_usd)}</>}</p>
        <TripStays trip={trip} entries={data.entries} today={today} onEdit={actions.onEdit}
          onAdd={() => setEditor({ type: 'entry', trip, stay: true })} />
        {notice.feedback}
      </div>
      <TripTimeline trip={trip} entries={data.entries} today={today} {...actions}
        onAdd={day => setEditor({ type: 'entry', trip, day })} />
    </>}
    {editor?.type === 'trip' && <TripForm trip={editor.trip} userId={userId} onClose={close} onSaved={saved => {
      apply(previous => previous && { ...previous, trip: saved });
      close();
      notice.show();
    }} />}
    {editor?.type === 'entry' && <TripEntryForm
      trip={trip ?? editor.trip} entry={editor.entry} day={editor.day} stay={editor.stay} userId={userId}
      onClose={close} onSaved={saveEntry} onDeleted={removeEntry} />}
    {editor?.type === 'deleteTrip' && <DeleteTripDialog trip={editor.trip} onClose={close} onDeleted={() => navigate('/trips', { replace: true })} />}
    {editor?.type === 'deleteEntry' && <DeleteEntryDialog entry={editor.entry} onClose={close} onDeleted={() => removeEntry(editor.entry)} />}
  </main>;
}

export function TripRoute({ userId }: { userId: string }) {
  const { id } = useParams();
  return <TripPage key={`${userId}:${id}`} id={id!} userId={userId} />;
}
