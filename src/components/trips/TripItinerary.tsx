import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatUSD } from '../../lib/money';
import { appleDirections, dayRoute, expandedDays, formatTripDay, itineraryDays, selectStays, tripDayNumber, tripLength, tripLink } from '../../lib/trips';
import type { Trip, TripEntry } from '../../lib/types';
import { Disclosure } from '../Disclosure';

type EditEntry = { onEdit: (entry: TripEntry) => void };
type EntryActions = EditEntry & { onDelete: (entry: TripEntry) => void };

function MapsLink({ href, children }: { href?: string; children: string }) {
  return href ? <a className="trip-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a> : null;
}

function EntryDetails({ entry, onEdit, onDelete }: EditEntry & { entry: TripEntry; onDelete?: EntryActions['onDelete'] }) {
  const link = tripLink(entry.link);
  return <div className="trip-entry-details">
    {entry.address && <p>{entry.address}</p>}
    {entry.notes && <p>{entry.notes}</p>}
    {entry.cost_usd !== null && <p>Cost {formatUSD(entry.cost_usd)}</p>}
    <div className="actions">
      <MapsLink href={appleDirections([entry.address])}>Directions</MapsLink>
      {link && <a className="trip-link" href={link} target="_blank" rel="noopener noreferrer">Open link</a>}
      <button type="button" onClick={() => onEdit(entry)}>Edit</button>
      {onDelete && <button className="danger" type="button" onClick={() => onDelete(entry)}>Delete</button>}
    </div>
  </div>;
}

function StayCard({ stay, length, onEdit }: EditEntry & { stay: TripEntry; length: number }) {
  function dayLabel(day: number | null) {
    if (day == null) return 'Not sure';
    return day > length ? `Day ${day} (outside trip)` : `Day ${day}`;
  }
  const { day_number: start, end_day_number: end } = stay;
  const checkIn = dayLabel(start);
  const checkOut = dayLabel(end);
  const range = start !== null && end !== null && start <= length && end <= length
    ? `Day ${start} → ${end}` : `${checkIn} → ${checkOut}`;
  return <article className="trip-stay-card">
    <div className="trip-stay-heading">
      <h3>{stay.title}</h3>
      <p className="trip-stay-range"><span aria-hidden="true">{range}</span>
        <span className="visually-hidden">{`Check-in ${checkIn}, check-out ${checkOut}`}</span>
      </p>
    </div>
    <EntryDetails entry={stay} onEdit={onEdit} />
  </article>;
}

export function TripStays({ trip, entries, today, onAdd, onEdit }: EditEntry & {
  trip: Trip; entries: TripEntry[]; today: string; onAdd: () => void;
}) {
  const { primary, others } = selectStays(trip, entries, today);
  const length = tripLength(trip);
  if (!primary) return <button type="button" onClick={onAdd}>+ Add stay</button>;
  return <section className="trip-stays" aria-label="Stays">
    <StayCard stay={primary} length={length} onEdit={onEdit} />
    <div className="trip-stay-controls">
      {others.length > 0 && <Disclosure instant summary={() => 'Other stays'}>
        <div className="trip-other-stays">{others.map(stay => <StayCard key={stay.id} stay={stay} length={length} onEdit={onEdit} />)}</div>
      </Disclosure>}
      <button className="trip-add-stay" type="button" onClick={onAdd}>+ Add stay</button>
    </div>
  </section>;
}

function useExpandedDays(timeline: React.RefObject<HTMLDivElement | null>, days: ReturnType<typeof itineraryDays>, first: number) {
  const [expanded, setExpanded] = useState([0]);
  useLayoutEffect(() => {
    const list = timeline.current;
    if (!list) return;
    const sections = [...list.querySelectorAll<HTMLElement>('[data-trip-day]')];
    const headers = sections.map(section => section.querySelector<HTMLElement>('[data-day-header]')!);
    const bodies = sections.map(section => section.querySelector<HTMLElement>('[data-day-body]')!);
    function measure() {
      if (!list || !sections.length) return;
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      const heights = headers.map((header, index) => {
        const collapsed = header.offsetHeight + (index ? gap : 0);
        return { collapsed, expanded: collapsed + bodies[index].offsetHeight };
      });
      const top = list.getBoundingClientRect().top + window.scrollY;
      const fitted = expandedDays(heights, window.innerHeight - top, first);
      setExpanded(previous => previous.length === fitted.length && fitted.every((day, index) => day === previous[index]) ? previous : fitted);
    }
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    // Day bodies stay measurable while collapsed. Observe the trip summary too, as its height can change.
    if (list.previousElementSibling) observer?.observe(list.previousElementSibling);
    headers.forEach(header => observer?.observe(header));
    bodies.forEach(body => observer?.observe(body));
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [timeline, days, first]);
  return expanded;
}

export function TripTimeline({ trip, entries, today, onAdd, ...actions }: EntryActions & {
  trip: Trip; entries: TripEntry[]; today: string; onAdd: (day: number | null) => void;
}) {
  const timeline = useRef<HTMLDivElement>(null);
  const id = useId();
  const days = useMemo(() => itineraryDays(trip, entries), [trip, entries]);
  const todayNumber = tripDayNumber(trip, today);
  const first = todayNumber >= 1 && todayNumber <= days.length - 1 ? todayNumber - 1 : 0;
  const autoExpanded = useExpandedDays(timeline, days, first);
  const [manual, setManual] = useState<Record<string, boolean>>({});

  return <div className="trip-timeline" ref={timeline}>
    {days.map((group, index) => {
      const key = group.day ?? 'unscheduled';
      const open = manual[key] ?? autoExpanded.includes(index);
      const contentId = `${id}-${key}`;
      return <section className="trip-day" key={key} data-trip-day>
        <h2 data-day-header><button type="button" aria-expanded={open} aria-controls={contentId}
          onClick={() => setManual(previous => ({ ...previous, [key]: !open }))}>
          <span>{group.date ? `Day ${group.day} · ${formatTripDay(group.date)}` : 'Not scheduled yet'}</span>
          <span className="trip-day-count" aria-hidden="true">{!open && group.entries.length > 0 ? `${group.entries.length} ` : ''}{open ? '▴' : '▾'}</span>
        </button></h2>
        <div className="trip-day-panel" id={contentId} data-collapsed={open ? undefined : true} inert={!open} aria-hidden={!open}>
          <div className="trip-day-body" data-day-body>
            <div className="trip-day-tools actions">
              <button type="button" onClick={() => onAdd(group.day)} aria-label={group.day ? `Add to Day ${group.day}` : 'Add an unscheduled entry'}>+ Add</button>
              <MapsLink href={dayRoute(group)}>Route</MapsLink>
            </div>
            {group.entries.map(entry => <Disclosure className="trip-entry" key={entry.id} instant summary={() => <>
              {entry.time && <time>{entry.time.slice(0, 5)}</time>}
              <span>{entry.title}</span>
            </>}>
              <EntryDetails entry={entry} {...actions} />
            </Disclosure>)}
          </div>
        </div>
      </section>;
    })}
  </div>;
}
