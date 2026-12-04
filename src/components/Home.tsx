import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useOfflineTrips } from '../context/OfflineTripsContext';
import { budgetSummary, formatUSD } from '../lib/money';
import { loadNotebook, readActivity, type NotebookData } from '../lib/shopping';
import { packingBringers } from '../lib/trip-lists';
import { appleDirections, localDate, selectStays, tripCountdown, tripDayNumber, tripLength } from '../lib/trips';
import { Avatar } from './Avatar';
import { rememberTripView, type TripView } from './trips/tripView';

const money = (amount: number) => formatUSD(amount).replace(/\.00$/, '');

function budgetLine(data: NotebookData, userId: string) {
  const selected = readActivity(`our-little-list:activity:${userId}`);
  const list = data.lists.find(row => row.id === selected) ?? data.lists[0];
  const budget = list && data.budgets.find(row => row.list_id === list.id && row.user_id === userId);
  if (!list || !budget) return undefined;
  const { remaining } = budgetSummary(data.items.filter(item => item.list_id === list.id && item.owner_id === userId), data.options, budget, list);
  return { over: remaining < 0, amount: money(Math.abs(remaining)), total: money(budget.amount_usd) };
}

function ShoppingDoor({ userId, offline }: { userId: string; offline: boolean }) {
  const [line, setLine] = useState<ReturnType<typeof budgetLine>>();
  useEffect(() => {
    if (offline) return;
    let active = true;
    // The door still opens Shopping when the budget cannot be read.
    void Promise.resolve().then(loadNotebook).then(data => {
      if (active) setLine(budgetLine(data, userId));
    }).catch(() => {});
    return () => { active = false; };
  }, [userId, offline]);
  return <Link className="door" to="/shopping">
    <span className="door-title">Shopping</span>
    {line && <span><span className="highlight">{line.over ? `Over by ${line.amount}` : `${line.amount} left`}</span> of your {line.total}</span>}
  </Link>;
}

function NextTrip({ userId }: { userId: string }) {
  const { feed, offline, refreshOnOpen } = useOfflineTrips();
  const { state: { partner } } = useAuth();
  useEffect(refreshOnOpen, [refreshOnOpen]);
  if (!feed) return null;
  const today = localDate();
  const trip = feed.trips.filter(row => row.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  if (!trip) return offline ? null : <article className="next-trip">
    <p className="next-trip-kind">No trip coming up</p>
    <Link className="next-trip-primary" to="/trips">Plan a new trip</Link>
  </article>;
  const detail = feed.details.find(row => row.trip.id === trip.id);
  const day = tripDayNumber(trip, today);
  const happening = day >= 1;
  const stay = happening && detail ? selectStays(trip, detail.entries, today).primary : undefined;
  const directions = stay && appleDirections([stay.address]);
  const mine = detail?.lists?.packing.flatMap(row => packingBringers(row).filter(box => box.member_id === userId)) ?? [];
  const open = (view: TripView) => () => rememberTripView(trip.id, view);
  return <article className="next-trip" style={partner ? { '--personal': partner.color } as React.CSSProperties : undefined}>
    <p className="next-trip-kind">{happening ? 'Happening now' : 'Next trip'}</p>
    <h2>{trip.name}</h2>
    <p><span className="highlight">{happening ? `Today is day ${day} of ${tripLength(trip)}` : tripCountdown(trip, today)}</span></p>
    {stay && <p className="next-trip-note">Staying at {stay.title}</p>}
    {!happening && mine.length > 0 && <p className="next-trip-note">You have packed {mine.filter(box => box.checked).length} of {mine.length}</p>}
    {happening ? <>
      <Link className="next-trip-primary" to={`/trips/${trip.id}`} onClick={open('plan')}>Open today’s plan</Link>
      {directions && <a className="next-trip-secondary" href={directions} target="_blank" rel="noopener noreferrer">Directions to {stay!.title}</a>}
    </> : <>
      <Link className="next-trip-primary" to={`/trips/${trip.id}`} onClick={open('packing')}>Continue packing</Link>
      <Link className="next-trip-secondary" to={`/trips/${trip.id}`} onClick={open('plan')}>Open plan</Link>
    </>}
  </article>;
}

export function HomeSpaces() {
  const { state } = useAuth();
  const me = state.profile!;
  const offline = Boolean(state.offline);
  return <>
    <div className="home-pair" aria-hidden="true">
      <Avatar animal={me.animal} color={me.color} size={72} />
      {state.partner && <Avatar animal={state.partner.animal} color={state.partner.color} size={72} />}
    </div>
    <NextTrip userId={state.userId!} />
    <nav className="choice-links" aria-label="Choose a space">
      <ShoppingDoor userId={state.userId!} offline={offline} />
      <Link className="door slim" to="/trips">All trips</Link>
    </nav>
  </>;
}
