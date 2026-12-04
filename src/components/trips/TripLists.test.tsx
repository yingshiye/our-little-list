import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { tripCosts } from '../../lib/trip-lists';
import type { TripEntry } from '../../lib/types';
import { TripBudget, TripCosts, TripListEditor, TripPacking, TripTodos } from './TripLists';

const shared = { id: 'row', trip_id: 'trip', created_by: 'a', created_at: '2026-12-01T00:00:00Z' };
const actions = { onAdd: vi.fn(), onTick: vi.fn(), onEdit: vi.fn() };
const people = { me: 'a', partnerName: 'Partner' };

afterEach(() => vi.unstubAllGlobals());

it.each([() => 'invalid', () => { throw new Error('Storage unavailable'); }])('defaults both lists to Added with unusable preferences', getItem => {
  vi.stubGlobal('localStorage', { getItem });
  const markup = renderToStaticMarkup(<>
    <TripTodos rows={[{ ...shared, name: 'Buy tickets', done: false, assignee_id: null }]} people={people} disabled {...actions} />
    <TripPacking rows={[{ ...shared, name: 'Boots', checks: [] }]} people={people} disabled {...actions} />
  </>);
  expect(markup.match(/<option value="added" selected="">Added<\/option>/g)).toHaveLength(2);
});

it('restores separate sort settings offline and hides the control on empty lists', () => {
  const getItem = vi.fn().mockReturnValueOnce('who').mockReturnValueOnce('name');
  vi.stubGlobal('localStorage', { getItem });
  const todos = renderToStaticMarkup(<TripTodos rows={[{ ...shared, name: 'Buy tickets', done: false, assignee_id: null }]}
    people={people} disabled {...actions} />);
  const packing = renderToStaticMarkup(<TripPacking rows={[{ ...shared, name: 'Boots', checks: [] }]}
    people={people} disabled {...actions} />);
  expect(todos).toMatch(/Sort<select><option value="added">Added<\/option>.*<option value="who" selected="">Who/);
  expect(packing).toMatch(/Sort<select><option value="added">Added<\/option><option value="name" selected="">Name/);
  expect(getItem.mock.calls[0][0]).not.toBe(getItem.mock.calls[1][0]);
  const empty = renderToStaticMarkup(<>
    <TripTodos rows={[]} people={people} disabled {...actions} />
    <TripPacking rows={[]} people={people} disabled {...actions} />
  </>);
  expect(empty).not.toContain('<select');
});

it('puts the viewer first, leaves non-bringer cells empty, and makes the offline boxes read-only', () => {
  const rows = [{ ...shared, name: 'Boots', checks: [
    { member_id: 'a', checked: true }, { member_id: 'b', checked: true, bringing: false },
  ] }];
  const online = renderToStaticMarkup(<TripPacking rows={rows} people={{ me: 'b', partner: 'a', partnerName: 'Alex' }} disabled={false} {...actions} />);
  expect(online).toMatch(/<th scope="col"><span>Me<\/span><small>0 of 0<\/small><\/th><th scope="col"><span>Alex<\/span><small>1 of 1<\/small><\/th>/);
  expect(online).toMatch(/<td><\/td><td><label[^>]*><input type="checkbox" aria-label="Boots · Alex" checked=""/);
  expect(online.match(/type="checkbox"/g)).toHaveLength(1);

  const offline = renderToStaticMarkup(<TripPacking rows={rows} people={{ me: 'a', partner: 'b', partnerName: 'Bob' }} disabled {...actions} />);
  expect(offline).toMatch(/<td><label[^>]*><input type="checkbox" aria-label="Boots · Me" disabled="" checked="".*?<\/td><td><\/td>/);
  expect(offline).not.toMatch(/<form|<button/);
});

it('keeps the current bringer selected while the partner is unavailable', () => {
  const row = { ...shared, name: 'Boots', checks: [{ member_id: 'b', checked: true, bringing: true }] };
  const markup = renderToStaticMarkup(<TripListEditor editor={{ kind: 'packing', row }} tripId="trip"
    people={{ me: 'a', partnerName: 'Partner' }} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />);
  expect(markup).toContain('role="group" aria-label="Who brings it"');
  expect(markup).toContain('<button type="button" aria-pressed="false" disabled="">Both</button>');
  expect(markup).toContain('<button type="button" aria-pressed="false">Me</button>');
  expect(markup).toContain('<button type="button" aria-pressed="true" disabled="">Partner</button>');
});

it('sorts unfinished to-dos above completed ones and labels the assignee relative to the viewer', () => {
  const rows = [{ ...shared, done: true, name: 'Buy tickets', assignee_id: 'a' },
    { ...shared, id: 'later', done: false, name: 'Book hotel', assignee_id: 'b' }];
  const markup = renderToStaticMarkup(<TripTodos rows={rows} people={{ me: 'b', partner: 'a', partnerName: 'Alex' }} disabled {...actions} />);
  expect(markup.indexOf('Book hotel')).toBeLessThan(markup.indexOf('Buy tickets'));
  expect(markup).toMatch(/Book hotel<\/span><span class="trip-assignee">Me<\/span>/);
  expect(markup).toMatch(/Buy tickets<\/span><span class="trip-assignee">Alex<\/span>/);
});

it('offers expenses from Plan, shows linked costs as read-only offline, and requires the two expense fields', () => {
  const entry: TripEntry = {
    ...shared, title: 'Ferry', day_number: 1, time: null, address: null, notes: null, link: null,
    cost_usd: 80, is_stay: false, end_day_number: null, updated_at: shared.created_at,
  };
  const expense = { ...shared, name: 'Garage', amount_usd: 25.50 };
  const summary = tripCosts([entry], [expense], 100);
  const budget = renderToStaticMarkup(<TripBudget summary={summary} onCosts={vi.fn()} />);
  expect(budget).toContain('$105.50 of $100');
  expect(budget).toContain('$5.50 over');
  const costs = (editable: boolean) => renderToStaticMarkup(<TripCosts summary={summary} onClose={vi.fn()}
    onAdd={editable ? vi.fn() : undefined} onEntry={editable ? vi.fn() : undefined} onExpense={editable ? vi.fn() : undefined} />);
  expect(costs(true)).toMatch(/<button[^>]*><span>Ferry<\/span><span>\$80.00<\/span><\/button>.*<button[^>]*><span>Garage<\/span><span>\$25.50<\/span><\/button>/);
  expect(costs(false)).toContain('>Garage<');
  expect(costs(false).match(/<button/g)).toHaveLength(1);
  const editor = renderToStaticMarkup(<TripListEditor editor={{ kind: 'expenses' }} tripId="trip"
    people={{ me: 'a', partner: 'b', partnerName: 'Bob' }} onClose={vi.fn()} onSaved={vi.fn()} onDeleted={vi.fn()} />);
  expect(editor).toMatch(/Name<input required=/);
  expect(editor).toMatch(/Amount \(USD\)<input type="number" required=/);
});
