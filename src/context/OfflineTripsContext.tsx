import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMatch } from 'react-router-dom';
import { offlineCacheEpoch, readCachedAccount, readCachedTrips, saveCachedTrips, type OfflineTrips } from '../lib/offline-cache';
import { browserOffline, isCredentialError, isNetworkError, offlineFallbackDelay } from '../lib/offline-network';
import { useOfflineShellReady } from '../lib/offline-shell';
import { localDate } from '../lib/trips';
import { loadTripEntries, loadTrips, type TripData } from '../lib/trips-api';
import type { Trip } from '../lib/types';
import { useAuth } from './AuthContext';

type TripFeed = { trips: Trip[]; details: TripData[] };
type OfflineTripState = {
  feed?: TripFeed;
  error: string;
  offline: boolean;
  saved: OfflineTrips | null;
};
type OfflineTripAccess = OfflineTripState & {
  shellReady: boolean;
  reload: () => void;
  refreshOnOpen: () => void;
  canWrite: () => boolean;
  reportFailure: (error: unknown) => 'offline' | 'handled' | undefined;
  apply: (id: string, change: (current: TripData | undefined) => TripData | null) => void;
};

const OfflineTripsContext = createContext<OfflineTripAccess>({
  error: '', offline: false, saved: null, shellReady: false,
  reload: () => {}, refreshOnOpen: () => {}, canWrite: () => !browserOffline(), reportFailure: () => undefined, apply: () => {},
});
export const useOfflineTrips = () => useContext(OfflineTripsContext);

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
export function OfflineStatus({ savedAt }: { savedAt?: number }) {
  return <p className="offline-status" role="status">{savedAt === undefined
    ? 'Offline' : `Offline · saved ${dateFormat.format(savedAt)}, ${timeFormat.format(savedAt)}`}</p>;
}

function fromCache(saved: OfflineTrips | null): TripFeed | undefined {
  return saved ? { trips: saved.data.map(row => row.trip), details: saved.data } : undefined;
}

export function OfflineTripsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const { state: auth, retry, rejectCredentials } = useAuth();
  const inTrips = useMatch('/trips/*') !== null;
  const [state, setState] = useState<OfflineTripState>(() => {
    const saved = readCachedTrips(userId);
    const offline = Boolean(auth.offline || browserOffline());
    return { feed: offline ? fromCache(saved) : undefined, offline, saved, error: '' };
  });
  const [attempt, setAttempt] = useState(0);
  const shellReady = useOfflineShellReady();
  const latest = useRef(state);
  latest.current = state;
  const authOffline = useRef(auth.offline);
  authOffline.current = auth.offline;
  const request = useRef(0);
  const readOnly = useRef(state.offline);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const epoch = useRef(offlineCacheEpoch());
  const credentialHandler = useRef(rejectCredentials);
  credentialHandler.current = rejectCredentials;

  const useCache = useCallback(() => {
    const saved = readCachedTrips(userId);
    readOnly.current = true;
    setState(previous => ({ feed: previous.feed ?? fromCache(saved), offline: true, saved, error: '' }));
  }, [userId]);

  const reportFailure = useCallback<OfflineTripAccess['reportFailure']>(error => {
    if (epoch.current !== offlineCacheEpoch()) return 'handled';
    if (isCredentialError(error)) {
      request.current++;
      readOnly.current = true;
      credentialHandler.current?.();
      return 'handled';
    }
    if (isNetworkError(error) || browserOffline()) {
      useCache();
      clearTimeout(retryTimer.current);
      if (!browserOffline() && typeof document !== 'undefined') retryTimer.current = setTimeout(() => {
        if (document.visibilityState === 'visible') setAttempt(n => n + 1);
      }, 15_000);
      return 'offline';
    }
  }, [useCache]);

  useEffect(() => {
    clearTimeout(retryTimer.current);
    const current = ++request.current;
    const currentEpoch = offlineCacheEpoch();
    epoch.current = currentEpoch;
    if (auth.offline || browserOffline()) { useCache(); return; }
    const isCurrent = () => current === request.current && currentEpoch === offlineCacheEpoch();
    const timer = setTimeout(() => {
      if (isCurrent() && (latest.current.feed || readCachedTrips(userId))) useCache();
    }, offlineFallbackDelay);
    setState(previous => previous.error ? { ...previous, error: '' } : previous);
    void loadTrips().then(async trips => {
      if (!isCurrent()) return;
      const today = localDate();
      const details = await Promise.all(trips.filter(trip => trip.end_date >= today)
        .map(async trip => ({ trip, entries: await loadTripEntries(trip.id) })));
      if (!isCurrent()) return;
      if (browserOffline()) { useCache(); return; }
      const saved = saveCachedTrips(userId, details);
      readOnly.current = false;
      setState({ feed: { trips, details }, offline: false, saved, error: '' });
    }).catch(error => {
      if (isCurrent() && !reportFailure(error)) {
        setState(previous => ({ ...previous, error: error instanceof Error ? error.message : 'Try again.' }));
      }
    }).finally(() => clearTimeout(timer));
    return () => {
      request.current++;
      clearTimeout(timer);
      clearTimeout(retryTimer.current);
    };
  }, [auth, attempt, userId, useCache, reportFailure]);

  const refreshOnOpen = useCallback(() => {
    if (latest.current.feed && !authOffline.current && !readOnly.current) setAttempt(n => n + 1);
  }, []);

  function reload() {
    if (auth.offline) retry();
    else setAttempt(n => n + 1);
  }
  function apply(id: string, change: (current: TripData | undefined) => TripData | null) {
    if (epoch.current !== offlineCacheEpoch()) return;
    request.current++;
    const feed = latest.current.feed;
    const row = change(feed?.details.find(data => data.trip.id === id));
    const details = feed?.details.filter(data => data.trip.id !== id) ?? [];
    const trips = feed?.trips.filter(trip => trip.id !== id) ?? [];
    if (row) {
      trips.push(row.trip);
      details.push(row);
    }
    trips.sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name));
    const byId = new Map(details.map(data => [data.trip.id, data]));
    const active = trips.filter(trip => trip.end_date >= localDate());
    const saved = feed && active.every(trip => byId.has(trip.id))
      ? saveCachedTrips(userId, active.map(trip => byId.get(trip.id)!)) : null;
    const next = { ...latest.current, feed: { trips, details }, saved, error: '' };
    latest.current = next;
    setState(next);
    reload();
  }

  const accountOffline = auth.offline || browserOffline();
  const offline = Boolean(accountOffline || state.offline);
  return <OfflineTripsContext.Provider value={{ ...state, offline, reload, refreshOnOpen, reportFailure, apply,
    canWrite: () => !authOffline.current && !readOnly.current && !browserOffline() && epoch.current === offlineCacheEpoch(),
    shellReady: shellReady && Boolean(state.saved && readCachedAccount(userId)),
  }}>
    {(accountOffline || (inTrips && offline)) && <OfflineStatus savedAt={state.saved?.savedAt} />}
    {children}
  </OfflineTripsContext.Provider>;
}
