import { useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useOfflineTrips } from '../../context/OfflineTripsContext';
import { formatUSD } from '../../lib/money';
import {
  createTripExpense, deleteTripListRow, editTripExpense, editTripPackingItem, editTripTodo,
} from '../../lib/trip-lists-api';
import { packingBringers, sortTripPacking, sortTripTodos, tripCosts, tripSortLabels, type TripSort } from '../../lib/trip-lists';
import { optionalAmount } from '../../lib/trips';
import type { ProfileInput, TripEntry, TripExpense, TripPackingItem, TripTodo } from '../../lib/types';
import { Avatar } from '../Avatar';
import { useKeyboardInset } from '../screen';
import { ConfirmDelete } from '../ShoppingForms';
import { TripDialog, TripFormActions, useTripWrite } from './TripForms';

type Face = Pick<ProfileInput, 'animal' | 'color'>;
export type TripPeople = { me: string; partner?: string; partnerName: string; faces?: { me?: Face; partner?: Face } };

type Choice = { value: string; label: string; disabled?: boolean };

export function Choices({ label, options, value, disabled, onChange }: {
  label: string; options: Choice[]; value: string; disabled?: boolean; onChange: (value: string) => void;
}) {
  return <div className="quick-edit-segments choices-fill" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={value === option.value}
      disabled={disabled || option.disabled} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

function bringerChoices(people: TripPeople): Choice[] {
  return [
    { value: 'both', label: 'Both', disabled: !people.partner },
    { value: 'me', label: 'Me' },
    { value: 'partner', label: people.partnerName, disabled: !people.partner },
  ];
}

function chosenBringers(people: TripPeople, choice: string) {
  if (choice === 'me') return [people.me];
  if (people.partner && choice === 'both') return [people.me, people.partner];
  if (people.partner && choice === 'partner') return [people.partner];
}

type AddAttempt = { id: number; name: string; reason?: string; save: () => Promise<void> };

export function TripQuickAdd({ disabled, people, onAdd }: {
  disabled: boolean; people?: TripPeople; onAdd: (name: string, bringers: string[]) => Promise<void>;
}) {
  const { canWrite, reportFailure } = useOfflineTrips();
  const [name, setName] = useState('');
  const [choice, setChoice] = useState('both');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<AddAttempt[]>([]);
  const composing = useRef(false);
  const compositionEnter = useRef(false);
  const revision = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  useKeyboardInset(form);
  const bringers = people ? chosenBringers(people, choice) : [];
  const available = !disabled && bringers !== undefined;

  async function save(attempt: AddAttempt) {
    try {
      if (!canWrite()) throw new Error('Offline');
      await attempt.save();
    } catch (failure) {
      const result = reportFailure(failure);
      if (result === 'handled') return;
      const reason = result === 'offline' ? 'No connection.'
        : failure instanceof Error && failure.message.includes('migration') ? failure.message : 'Try again.';
      // The name stays in its own row, so a newer draft in the field is never overwritten.
      setFailed(previous => [...previous, { ...attempt, reason }]);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (composing.current || compositionEnter.current || disabled || !bringers || !name.trim()) return;
    if (!canWrite()) { setError('No connection. Not saved.'); return; }
    const id = ++revision.current;
    const draft = name;
    setName('');
    setError('');
    void save({ id, name: draft, save: () => onAdd(draft.trim(), bringers) });
  }

  return <>
    {(!disabled || name || error) && <form ref={form} className="trip-quick-add" onSubmit={submit}>
      {people && <div className="trip-who"><span>Who brings it</span>
        <Choices label="Who brings it" options={bringerChoices(people)} value={choice} disabled={disabled}
          onChange={value => { revision.current++; setChoice(value); }} />
      </div>}
      <input aria-label={people ? 'Packing item name' : 'To-do name'} placeholder={people ? 'Add item' : 'Add a to-do'}
        value={name} disabled={disabled} enterKeyHint="enter"
        onChange={event => { revision.current++; setName(event.target.value); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (event.key !== 'Enter') return;
          compositionEnter.current = composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
          // Let the input method commit the candidate and suppress any submit from that key.
          if (compositionEnter.current) setTimeout(() => { compositionEnter.current = false; }, 0);
        }} />
      <button className="primary" disabled={!available}>Add</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {!!failed.length && <ul className="trip-list-rows">
      {failed.map(attempt => <li className="trip-failed-add" key={attempt.id}>
        <p role="alert"><b>{attempt.name}</b><small>Not saved. {attempt.reason}</small></p>
        {!disabled && <button type="button" onClick={() => {
          setFailed(previous => previous.filter(row => row.id !== attempt.id));
          void save(attempt);
        }}>Retry</button>}
      </li>)}
    </ul>}
  </>;
}

export function TripCheck({ label, value, disabled, save, onFailure, onPendingChange }: {
  label: string; value: boolean; disabled: boolean;
  save: (checked: boolean) => Promise<void>; onFailure: (message: string) => void;
  onPendingChange?: (checked: boolean | undefined) => void;
}) {
  const { canWrite, reportFailure } = useOfflineTrips();
  const [pending, setPending] = useState<boolean>();
  const writing = useRef(false);

  async function toggle(checked: boolean) {
    if (writing.current || disabled || !canWrite()) return;
    writing.current = true;
    setPending(checked);
    onPendingChange?.(checked);
    onFailure('');
    try {
      await save(checked);
    } catch (error) {
      const result = reportFailure(error);
      if (result !== 'handled') {
        const reason = result === 'offline' ? ' No connection.' : error instanceof Error ? ` ${error.message}` : '';
        onFailure(`${label}: check not saved.${reason}`);
      }
    } finally {
      writing.current = false;
      setPending(undefined);
      onPendingChange?.(undefined);
    }
  }

  return <label className="trip-checkbox">
    <input type="checkbox" aria-label={label} checked={pending ?? value} disabled={disabled || pending !== undefined}
      onChange={event => void toggle(event.target.checked)} />
  </label>;
}

function useCheckFailures() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return {
    show: (key: string, message: string) => setErrors(previous => ({ ...previous, [key]: message })),
    feedback: Object.entries(errors).filter(([, value]) => value).map(([key, value]) => <p key={key} role="alert">{value}</p>),
  };
}

function usePendingChecks() {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  function update(key: string, checked: boolean | undefined) {
    setPending(previous => {
      const next = { ...previous };
      if (checked === undefined) delete next[key];
      else next[key] = checked;
      return next;
    });
  }
  return { pending, update };
}

function useTripSort(list: 'todos' | 'packing') {
  const key = `couple-lab:trip-sort:${list}`;
  const [sort, setSort] = useState<TripSort>(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === 'name' || saved === 'who') return saved;
    } catch { /* Storage may be unavailable. */ }
    return 'added';
  });
  function changeSort(next: TripSort) {
    setSort(next);
    try { localStorage.setItem(key, next); } catch { /* Keep the choice for this view. */ }
  }
  return { sort, changeSort };
}

function TripSortControl({ sort, changeSort }: ReturnType<typeof useTripSort>) {
  return <label className="trip-sort">Sort
    <select value={sort} onChange={event => changeSort(event.target.value as TripSort)}>
      {Object.entries(tripSortLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </label>;
}

function TripRowName({ disabled, onEdit, children }: { disabled: boolean; onEdit: () => void; children: ReactNode }) {
  return disabled ? <div className="trip-row-name">{children}</div>
    : <button className="trip-row-name" type="button" onClick={onEdit}>{children}</button>;
}

function who(face?: Face) {
  return face && { '--who': face.color } as CSSProperties;
}

function Assignee({ face, name }: { face?: Face; name: string }) {
  return <span className="trip-assignee">
    {face ? <>
      <span aria-hidden="true"><Avatar animal={face.animal} color={face.color} size={32} /></span>
      <span className="visually-hidden">{name}</span>
    </> : name}
  </span>;
}

function PackingHead({ name, face, done, total }: { name: string; face?: Face; done: number; total: number }) {
  return <th scope="col">
    {face && <span aria-hidden="true"><Avatar animal={face.animal} color={face.color} size={36} /></span>}
    <span>{name}</span>
    <small>{done} of {total}</small>
  </th>;
}

export function TripTodos({ rows, people, disabled, onAdd, onTick, onEdit }: {
  rows: TripTodo[]; people: TripPeople; disabled: boolean; onAdd: (name: string) => Promise<void>;
  onTick: (row: TripTodo, done: boolean) => Promise<void>; onEdit: (row: TripTodo) => void;
}) {
  const failures = useCheckFailures();
  const sort = useTripSort('todos');
  const checks = usePendingChecks();
  return <div className="trip-checklist">
    <TripQuickAdd disabled={disabled} onAdd={onAdd} />
    {failures.feedback}
    {rows.length > 0 && <p className="trip-left">{rows.filter(row => !(checks.pending[row.id] ?? row.done)).length} left</p>}
    {rows.length > 0 && <TripSortControl {...sort} />}
    {rows.length ? <ul className="trip-list-rows">
      {sortTripTodos(rows, sort.sort, people.me, row => checks.pending[row.id] ?? row.done).map(row => <li className="trip-todo-row" key={row.id}
        style={who(row.assignee_id ? row.assignee_id === people.me ? people.faces?.me : people.faces?.partner : undefined)}
        data-done={(checks.pending[row.id] ?? row.done) || undefined}>
        <TripCheck label={row.name} value={row.done} disabled={disabled} save={checked => onTick(row, checked)}
          onPendingChange={checked => checks.update(row.id, checked)}
          onFailure={message => failures.show(row.id, message)} />
        <TripRowName disabled={disabled} onEdit={() => onEdit(row)}>
          <span>{row.name}</span>
          {row.assignee_id && <Assignee face={row.assignee_id === people.me ? people.faces?.me : people.faces?.partner}
            name={row.assignee_id === people.me ? 'Me' : people.partnerName} />}
        </TripRowName>
      </li>)}
    </ul> : <p>No to-dos yet.</p>}
  </div>;
}

export function TripPacking({ rows, people, disabled, onAdd, onTick, onEdit }: {
  rows: TripPackingItem[]; people: TripPeople; disabled: boolean;
  onAdd: (name: string, bringers: string[]) => Promise<void>;
  onTick: (id: string, memberId: string, checked: boolean) => Promise<void>; onEdit: (row: TripPackingItem) => void;
}) {
  const failures = useCheckFailures();
  const sort = useTripSort('packing');
  const checks = usePendingChecks();
  const boxes = rows.flatMap(row => packingBringers(row).map(box => ({ ...box, checked: checks.pending[`${row.id}:${box.member_id}`] ?? box.checked })));
  const mineBoxes = boxes.filter(box => box.member_id === people.me);
  const theirBoxes = boxes.filter(box => box.member_id !== people.me);
  const count = (list: typeof boxes) => ({ done: list.filter(box => box.checked).length, total: list.length });
  return <div className="trip-checklist trip-packing">
    <TripQuickAdd disabled={disabled} people={people} onAdd={onAdd} />
    {failures.feedback}
    {rows.length > 0 && <TripSortControl {...sort} />}
    {rows.length ? <table className="trip-packing-table" aria-label="Packing list">
      <thead><tr><th scope="col">Item</th>
        <PackingHead name="Me" face={people.faces?.me} {...count(mineBoxes)} />
        <PackingHead name={people.partnerName} face={people.faces?.partner} {...count(theirBoxes)} />
      </tr></thead>
      <tbody>{sortTripPacking(rows, sort.sort, people.me,
        (row, box) => checks.pending[`${row.id}:${box.member_id}`] ?? box.checked).map(row => {
        const bringers = packingBringers(row);
        const mine = bringers.find(box => box.member_id === people.me);
        const partner = bringers.find(box => people.partner ? box.member_id === people.partner : box.member_id !== people.me);
        return <tr key={row.id}>
          <th scope="row"><TripRowName disabled={disabled} onEdit={() => onEdit(row)}>{row.name}</TripRowName></th>
          {[mine, partner].map((box, column) => <td key={column} style={who(column === 0 ? people.faces?.me : people.faces?.partner)}>{box && <TripCheck key={box.member_id}
            label={`${row.name} · ${column === 0 ? 'Me' : people.partnerName}`} value={box.checked} disabled={disabled}
            save={checked => onTick(row.id, box.member_id, checked)}
            onPendingChange={checked => checks.update(`${row.id}:${box.member_id}`, checked)}
            onFailure={message => failures.show(`${row.id}:${box.member_id}`, message)} />}</td>)}
        </tr>;
      })}</tbody>
    </table> : <p>No packing items yet.</p>}
  </div>;
}

export type ListEditor =
  | { kind: 'todos'; row: TripTodo }
  | { kind: 'packing'; row: TripPackingItem }
  | { kind: 'expenses'; row?: TripExpense };

export function TripListEditor({ editor, tripId, people, onClose, onSaved, onDeleted }: {
  editor: ListEditor; tripId: string; people: TripPeople; onClose: () => void;
  onSaved: (saved: ListEditor) => void; onDeleted: (deleted: ListEditor) => void;
}) {
  const { offline, canWrite, action } = useTripWrite(true);
  const [name, setName] = useState(editor.row?.name ?? '');
  const [assignee, setAssignee] = useState(editor.kind === 'todos' ? editor.row.assignee_id ?? '' : '');
  const [amount, setAmount] = useState(editor.kind === 'expenses' ? editor.row?.amount_usd.toString() ?? '' : '');
  const bringers = editor.kind === 'packing' ? packingBringers(editor.row) : [];
  const initialChoice = bringers.length === 2 ? 'both' : bringers[0]?.member_id === people.me ? 'me' : 'partner';
  const [choice, setChoice] = useState(initialChoice);
  const label = { todos: 'to-do', packing: 'packing item', expenses: 'expense' }[editor.kind];

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      if (!canWrite()) throw new Error('Offline');
      const updatedName = name === editor.row?.name ? name : name.trim();
      if (!updatedName) throw new Error('Enter a name.');
      if (editor.kind === 'todos') {
        const row = await editTripTodo(editor.row, { name: updatedName, assignee_id: assignee || null });
        onSaved({ kind: 'todos', row });
      } else if (editor.kind === 'packing') {
        const nextBringers = choice === initialChoice ? undefined : chosenBringers(people, choice);
        if (choice !== initialChoice && !nextBringers) throw new Error('Choose who brings this item.');
        const row = await editTripPackingItem(editor.row.id, {
          name: updatedName === editor.row.name ? undefined : updatedName,
          bringers: nextBringers,
        });
        onSaved({ kind: 'packing', row });
      } else {
        const dollars = optionalAmount(amount, 'Amount');
        if (dollars === null) throw new Error('Enter an amount.');
        const input = { name: updatedName, amount_usd: dollars };
        const row = editor.row ? await editTripExpense(editor.row, input) : await createTripExpense(tripId, people.me, input);
        onSaved({ kind: 'expenses', row });
      }
    });
  }

  return <TripDialog title={`${editor.row ? 'Edit' : 'Add'} ${label}`} busy={action.busy} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="trip-fields" disabled={action.busy || offline}>
        <label className="field">Name<input required value={name} onChange={event => setName(event.target.value)} /></label>
        {editor.kind === 'todos' && <div className="field"><span>Who does it</span>
          <Choices label="Who does it" value={assignee} onChange={setAssignee} options={[
            { value: '', label: 'Nobody' },
            { value: people.me, label: 'Me' },
            ...people.partner || (editor.row.assignee_id && editor.row.assignee_id !== people.me)
              ? [{ value: people.partner ?? editor.row.assignee_id!, label: people.partnerName }] : [],
          ]} />
        </div>}
        {editor.kind === 'packing' && <div className="field"><span>Who brings it</span>
          <Choices label="Who brings it" value={choice} onChange={setChoice} options={bringerChoices(people)} />
        </div>}
        {editor.kind === 'expenses' && <label className="field">Amount (USD)
          <input type="number" required min="0" step="any" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
        </label>}
      </fieldset>
      <TripFormActions {...action} offline={offline} onClose={onClose}
        label={editor.kind === 'expenses' ? editor.row ? 'Save expense' : 'Add expense' : editor.kind === 'todos' ? 'Save to-do' : 'Save item'} />
      {editor.row && <div className="trip-entry-delete">
        <ConfirmDelete label={label} busy={action.busy} disabled={offline} onDelete={() => void action.run(async () => {
          if (!canWrite()) throw new Error('Offline');
          if (!editor.row) return;
          await deleteTripListRow(editor.kind, editor.row);
          onDeleted(editor);
        })} />
      </div>}
    </form>
  </TripDialog>;
}

const tripMoney = (amount: number) => formatUSD(amount).replace(/\.00$/, '');

export function TripBudget({ summary, onCosts, onAdd }: {
  summary: ReturnType<typeof tripCosts>; onCosts: () => void; onAdd?: () => void;
}) {
  if (!summary.visible) return onAdd && <button className="trip-meta-action" type="button" onClick={onAdd}>+ Expense</button>;
  const label = summary.budget === null ? tripMoney(summary.total) : `${tripMoney(summary.total)} of ${tripMoney(summary.budget)}`;
  return <button className="trip-meta-action trip-budget" type="button" onClick={onCosts} aria-haspopup="dialog"
    data-over={summary.over > 0 || undefined}>
    <span className="visually-hidden">Costs: </span>
    <span className="trip-budget-total">{label}</span>
    <span className="trip-budget-more" aria-hidden="true">Costs</span>
    {summary.progress !== null && <span className="trip-budget-track" aria-hidden="true">
      <span style={{ width: `${summary.progress * 100}%` }} />
    </span>}
    {summary.over > 0 && <span className="trip-budget-over">{tripMoney(summary.over)} over</span>}
  </button>;
}

export function TripCosts({ summary, onClose, onAdd, onEntry, onExpense }: {
  summary: ReturnType<typeof tripCosts>; onClose: () => void; onAdd?: () => void;
  onEntry?: (entry: TripEntry) => void; onExpense?: (expense: TripExpense) => void;
}) {
  return <TripDialog title="Costs" busy={false} onClose={onClose}>
    <div className="trip-costs-total">
      <p><strong>Total {formatUSD(summary.total)}</strong>{summary.budget !== null && <span> of {tripMoney(summary.budget)}, {summary.over > 0
        ? `${tripMoney(summary.over)} over` : `${tripMoney(summary.budget - summary.total)} left`}</span>}</p>
      {summary.progress !== null && <span className="trip-budget-track" data-over={summary.over > 0 || undefined} aria-hidden="true">
        <span style={{ width: `${summary.progress * 100}%` }} />
      </span>}
    </div>
    {summary.costs.length ? <ul className="trip-list-rows">
      {summary.costs.map(cost => {
        const edit = cost.kind === 'entry'
          ? onEntry && (() => onEntry(cost.row))
          : onExpense && (() => onExpense(cost.row));
        return <li key={`${cost.kind}:${cost.row.id}`}>
          <TripRowName disabled={!edit} onEdit={() => edit?.()}>
            <span>{cost.name}</span><span>{formatUSD(cost.amount)}</span>
          </TripRowName>
        </li>;
      })}
    </ul> : <p>No costs yet.</p>}
    <div className="actions sheet-actions">
      {onAdd && <button className="primary" type="button" onClick={onAdd}>Add expense</button>}
      <button type="button" onClick={onClose}>Close</button>
    </div>
  </TripDialog>;
}
