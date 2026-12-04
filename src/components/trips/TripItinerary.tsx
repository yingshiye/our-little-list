import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatUSD } from '../../lib/money';
import { appleDirections, dayRoute, expandedDays, formatTripDay, formatTripTime, itineraryDays, selectStays, tripDayNumber, tripLength, tripLink } from '../../lib/trips';
import type { Trip, TripEntry } from '../../lib/types';
import { Disclosure } from '../Disclosure';

type EditEntry = { onEdit?: (entry: TripEntry) => void };

function MapsLink({ href, children }: { href?: string; children: string }) {
  return href ? <a className="trip-link" href={href} target="_blank" rel="noopener noreferrer">{children}</a> : null;
}

function EntryDetails({ entry, onEdit }: EditEntry & { entry: TripEntry }) {
  const link = tripLink(entry.link);
  return <div className="trip-entry-details">
    {entry.address && <p>{entry.address}</p>}
    {entry.notes && <p>{entry.notes}</p>}
    {entry.cost_usd !== null && <p>Cost {formatUSD(entry.cost_usd)}</p>}
    <div className="actions">
      <MapsLink href={appleDirections([entry.address])}>Directions</MapsLink>
      {link && <a className="trip-link" href={link} target="_blank" rel="noopener noreferrer">Open link</a>}
      {onEdit && <button type="button" onClick={() => onEdit(entry)}>Edit</button>}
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
  trip: Trip; entries: TripEntry[]; today: string; onAdd?: () => void;
}) {
  const { primary, others } = selectStays(trip, entries, today);
  const length = tripLength(trip);
  if (!primary) return onAdd ? <button type="button" onClick={onAdd}>+ Add stay</button> : null;
  return <section className="trip-stays" aria-label="Stays">
    <StayCard stay={primary} length={length} onEdit={onEdit} />
    <div className="trip-stay-controls">
      {others.length > 0 && <Disclosure instant summary={() => 'Other stays'}>
        <div className="trip-other-stays">{others.map(stay => <StayCard key={stay.id} stay={stay} length={length} onEdit={onEdit} />)}</div>
      </Disclosure>}
      {onAdd && <button className="trip-add-stay" type="button" onClick={onAdd}>+ Add stay</button>}
    </div>
  </section>;
}

// Refit when the trip dates, screen width or sidebar layout change. Content changes should
// leave other days alone while someone is reading an entry.
function useExpandedDays(timeline: React.RefObject<HTMLDivElement | null>, dayCount: number, first: number, visible: boolean) {
  const [expanded, setExpanded] = useState([0]);
  useLayoutEffect(() => {
    const list = timeline.current;
    if (!list || !visible) return;
    let active = true;
    let width = window.innerWidth;
    // Keep this in sync with the sidebar breakpoint in style.css.
    const sidebar = window.matchMedia('(min-width: 744px) and (min-height: 600px)');
    let wide = sidebar.matches;
    function measure() {
      if (!list) return;
      const sections = [...list.querySelectorAll<HTMLElement>('[data-trip-day]')];
      if (!sections.length) return;
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      const heights = sections.map((section, index) => {
        const collapsed = section.querySelector<HTMLElement>('[data-day-header]')!.offsetHeight + (index ? gap : 0);
        // Day bodies stay measurable while collapsed.
        return { collapsed, expanded: collapsed + section.querySelector<HTMLElement>('[data-day-body]')!.offsetHeight };
      });
      const top = list.getBoundingClientRect().top + window.scrollY;
      setExpanded(expandedDays(heights, window.innerHeight - top, first));
    }
    // Safari also fires resize when its toolbar shows or hides.
    function resized() {
      if (window.innerWidth === width && sidebar.matches === wide) return;
      width = window.innerWidth;
      wide = sidebar.matches;
      measure();
    }
    measure();
    // Web fonts can change row heights after the first measurement.
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(() => { if (active) measure(); });
    window.addEventListener('resize', resized);
    return () => {
      active = false;
      window.removeEventListener('resize', resized);
    };
  }, [timeline, dayCount, first, visible]);
  return expanded;
}

export function TripTimeline({ trip, entries, today, onAdd, onEdit, active = true }: EditEntry & {
  trip: Trip; entries: TripEntry[]; today: string; onAdd?: (day: number | null) => void; active?: boolean;
}) {
  const timeline = useRef<HTMLDivElement>(null);
  const id = useId();
  const days = useMemo(() => itineraryDays(trip, entries), [trip, entries]);
  const todayNumber = tripDayNumber(trip, today);
  const first = todayNumber >= 1 && todayNumber <= days.length - 1 ? todayNumber - 1 : 0;
  const autoExpanded = useExpandedDays(timeline, days.length, first, active);
  const [manual, setManual] = useState<Record<string, boolean>>({});

  return <div className="trip-timeline" ref={timeline}>
    {days.map((group, index) => {
      const key = group.day ?? 'unscheduled';
      const open = manual[key] ?? autoExpanded.includes(index);
      const contentId = `${id}-${key}`;
      return <section className="trip-day" key={key} data-trip-day data-open={open || undefined}>
        <h2 data-day-header><button type="button" aria-expanded={open} aria-controls={contentId}
          onClick={() => setManual(previous => ({ ...previous, [key]: !open }))}>
          <span className="trip-day-name">{group.date ? `Day ${group.day} · ${formatTripDay(group.date)}` : 'Not scheduled yet'}</span>
          <span className="trip-day-count" aria-hidden="true">{open ? 'Hide' : group.entries.length ? `${group.entries.length} ${group.entries.length === 1 ? 'plan' : 'plans'}` : 'Show'}</span>
        </button></h2>
        <div className="trip-day-panel" id={contentId} data-collapsed={open ? undefined : true} inert={!open} aria-hidden={!open}>
          <div className="trip-day-body" data-day-body>
            {group.entries.map(entry => <Disclosure className="trip-entry" key={entry.id} instant summary={() => <>
              <span className="trip-entry-time">{entry.time && <time>{formatTripTime(entry.time)}</time>}</span>
              <span className="trip-entry-title">{entry.title}</span>
            </>}>
              <EntryDetails entry={entry} onEdit={onEdit} />
            </Disclosure>)}
            <div className="trip-day-tools actions">
              {onAdd && <button type="button" onClick={() => onAdd(group.day)} aria-label={group.day ? `Add to Day ${group.day}` : 'Add an unscheduled entry'}>+ Add</button>}
              <MapsLink href={dayRoute(group)}>Route in Maps</MapsLink>
            </div>
          </div>
        </div>
      </section>;
    })}
  </div>;
}
