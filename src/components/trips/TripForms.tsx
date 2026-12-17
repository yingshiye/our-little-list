import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useOfflineTrips } from '../../context/OfflineTripsContext';
import { createTrip, createTripEntry, deleteTripEntry, editTrip, editTripEntry } from '../../lib/trips-api';
import { formatTripDayShort, optionalAmount, savedTripLink, tripLength, validateTrip, type EntryInput, type TripInput } from '../../lib/trips';
import type { Trip, TripEntry } from '../../lib/types';
import { Disclosure } from '../Disclosure';
import { FocusError } from '../Feedback';
import { WritingControl } from '../MotionFeedback';
import { ConfirmDelete, linkInputProps, useWrite } from '../ShoppingForms';
import { useKeyboardInset } from '../screen';

export function useTripWrite(unsaved = false) {
  const { offline, canWrite, reportFailure } = useOfflineTrips();
  const action = useWrite(error => {
    const failure = reportFailure(error);
    if (failure === 'offline') return 'No connection. Change not saved.';
    if (failure === 'handled') return '';
    if (unsaved) return error instanceof Error ? `Not saved. ${error.message}` : 'Not saved. Try again.';
  });
  return { action, offline, canWrite };
}

export function TripDialog({ title, busy, onClose, children }: {
  title: string; busy: boolean; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current!;
    // iOS scrolls the page behind the sheet to reveal the focused field, which leaves the sheet
    // under the keyboard on a short page. Focus without scrolling and put the page back on close.
    const view = element.ownerDocument?.defaultView;
    const [x, y] = view ? [view.scrollX, view.scrollY] : [0, 0];
    // Let the dialog itself take the opening focus, so the field is only ever focused without scrolling.
    element.setAttribute?.('autofocus', '');
    element.showModal();
    element.querySelector?.<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    view?.scrollTo(x, y);
    return () => {
      element.close();
      view?.scrollTo(x, y);
    };
  }, []);
  useKeyboardInset(dialog);
  return <dialog ref={dialog} className="trip-dialog paper" aria-labelledby={heading} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id={heading}>{title}</h2>
    {children}
  </dialog>;
}

export function TripFormActions({ busy, offline, onClose, error, label = 'Save' }: {
  busy: boolean; offline: boolean; onClose: () => void; error: string; label?: string;
}) {
  return <>
    {error && <FocusError message={error} />}
    <div className="actions sheet-actions">
      <WritingControl busy={busy}><button className="primary" disabled={busy || offline}>{label}</button></WritingControl>
      <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
    </div>
  </>;
}

export function TripForm({ trip, userId, spaceId, onSaved, onClose }: {
  trip?: Trip; userId: string; spaceId: string; onSaved: (trip: Trip) => void; onClose: () => void;
}) {
  const [where, setWhere] = useState(trip?.name ?? '');
  const [start, setStart] = useState(trip?.start_date ?? '');
  const [end, setEnd] = useState(trip?.end_date ?? '');
  const [budget, setBudget] = useState(trip?.budget_usd?.toString() ?? '');
  const { offline, canWrite, action } = useTripWrite();
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      if (!canWrite()) throw new Error('No connection.');
      const input: TripInput = {
        name: trip?.name === where ? where : where.trim(),
        start_date: start,
        end_date: end,
        budget_usd: optionalAmount(budget, 'Budget'),
      };
      validateTrip(input);
      onSaved(trip ? await editTrip(trip.id, trip, input) : await createTrip(userId, spaceId, input));
    });
  }

  return <TripDialog title={trip ? 'Edit trip' : 'New trip'} busy={action.busy} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="trip-fields" disabled={action.busy}>
        <label className="field">Where<input required value={where} onChange={event => setWhere(event.target.value)} /></label>
        <div className="trip-dates">
          <label className="field">Start date<input type="date" required value={start} onChange={event => setStart(event.target.value)} /></label>
          <label className="field">End date<input type="date" required min={start || undefined} value={end} onChange={event => setEnd(event.target.value)} /></label>
        </div>
        <label className="field">Budget (USD)<input type="number" min="0" step="any" inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} /></label>
      </fieldset>
      <TripFormActions {...action} offline={offline} onClose={onClose} label={trip ? 'Save trip' : 'Create trip'} />
    </form>
  </TripDialog>;
}

function DayPicker({ label, trip, value, onChange }: {
  label: string; trip: Trip; value: number | null; onChange: (value: number | null) => void;
}) {
  const id = useId();
  const length = tripLength(trip);
  const days = Array.from({ length }, (_, index) => index + 1);
  const date = (day: number) => formatTripDayShort(trip.start_date, day);
  const outside = value !== null && value > length;
  if (length >= 8) return <label className="field">{label}
    <select value={value ?? ''} onChange={event => onChange(event.target.value ? Number(event.target.value) : null)}>
      <option value="">Not sure</option>
      {days.map(day => <option key={day} value={day}>Day {day} · {date(day)}</option>)}
      {outside && <option value={value}>Day {value} (outside trip)</option>}
    </select>
  </label>;

  return <fieldset className="trip-day-picker radio-pills">
    <legend>{label}</legend>
    <div className="trip-day-pills">
      {[...days, null].map(day => <label key={day ?? 'unscheduled'}>
        <input className="visually-hidden" type="radio" name={id} checked={value === day} onChange={() => onChange(day)} />
        <span>{day == null ? 'Not sure' : <><span>Day {day}</span><span>{date(day)}</span></>}</span>
      </label>)}
    </div>
    {outside && <p className="hint">Day {value} is outside this trip.</p>}
  </fieldset>;
}

export function TripEntryForm({ trip, userId, entry, day = null, stay = false, onSaved, onClose, onDeleted }: {
  trip: Trip; userId: string; entry?: TripEntry; day?: number | null; stay?: boolean;
  onSaved: (entry: TripEntry) => void; onClose: () => void; onDeleted?: (entry: TripEntry) => void;
}) {
  const isStay = entry?.is_stay ?? stay;
  const initialTime = entry?.time?.slice(0, 5) ?? '';
  const [title, setTitle] = useState(entry?.title ?? '');
  const [dayNumber, setDayNumber] = useState(entry ? entry.day_number : day);
  const [checkout, setCheckout] = useState(entry?.end_day_number ?? null);
  const [time, setTime] = useState(initialTime);
  const [address, setAddress] = useState(entry?.address ?? '');
  const [cost, setCost] = useState(entry?.cost_usd?.toString() ?? '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [link, setLink] = useState(entry?.link ?? '');
  const { offline, canWrite, action } = useTripWrite();
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      if (!canWrite()) throw new Error('No connection.');
      if (!title.trim()) throw new Error('Enter a name.');
      if (dayNumber !== null && checkout !== null && checkout < dayNumber) {
        throw new Error('Check-out must be on or after check-in.');
      }
      const input: EntryInput = {
        title: title === entry?.title ? title : title.trim(),
        day_number: dayNumber,
        end_day_number: checkout,
        is_stay: isStay,
        time: time === initialTime ? entry?.time ?? null : time || null,
        address: address === (entry?.address ?? '') ? entry?.address ?? null : address.trim() || null,
        notes: notes === (entry?.notes ?? '') ? entry?.notes ?? null : notes.trim() || null,
        link: savedTripLink(link, entry?.link),
        cost_usd: optionalAmount(cost, 'Cost'),
      };
      onSaved(entry ? await editTripEntry(trip.id, entry.id, entry, input) : await createTripEntry(trip.id, userId, input));
    });
  }

  const heading = isStay ? entry ? 'Edit stay' : 'Add stay' : entry ? 'Edit entry' : 'Add to the plan';
  const saveLabel = `${entry ? 'Save' : 'Add'} ${isStay ? 'stay' : 'entry'}`;
  return <TripDialog title={heading} busy={action.busy} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="trip-fields" disabled={action.busy}>
        <label className="field">Name<input required value={title} onChange={event => setTitle(event.target.value)} /></label>
        <DayPicker label={isStay ? 'Check-in day' : 'Day'} trip={trip} value={dayNumber} onChange={setDayNumber} />
        {isStay && <DayPicker label="Check-out day" trip={trip} value={checkout} onChange={setCheckout} />}
        <label className="field">Address<input value={address} onChange={event => setAddress(event.target.value)} placeholder="Address or coordinates" /></label>
        <label className="field">Cost (USD)<input type="number" min="0" step="any" inputMode="decimal" value={cost} onChange={event => setCost(event.target.value)} /></label>
        <Disclosure className="trip-more" instant initialOpen={Boolean(entry?.time || entry?.notes || entry?.link)} summary={() => 'More'}>
          {!isStay && <label className="field">Time<input type="time" value={time} onChange={event => setTime(event.target.value)} /></label>}
          <label className="field">Notes<textarea className="auto-grow" value={notes} onChange={event => setNotes(event.target.value)} /></label>
          <label className="field">Link<input {...linkInputProps} inputMode="url" value={link} onChange={event => setLink(event.target.value)} /></label>
        </Disclosure>
      </fieldset>
      <TripFormActions {...action} offline={offline} onClose={onClose} label={saveLabel} />
      {entry && onDeleted && <div className="trip-entry-delete">
        <ConfirmDelete label={isStay ? 'stay' : 'entry'} busy={action.busy} disabled={offline} onDelete={() => void action.run(async () => {
          if (!canWrite()) throw new Error('No connection.');
          await deleteTripEntry(entry.trip_id, entry.id);
          onDeleted(entry);
        })} />
      </div>}
    </form>
  </TripDialog>;
}
