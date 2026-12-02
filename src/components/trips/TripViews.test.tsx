import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Trip, TripEntry } from '../../lib/types';
import { TripEntryForm } from './TripForms';
import { TripStays, TripTimeline } from './TripItinerary';

const timelineHooks = vi.hoisted(() => ({
  layoutEffect: undefined as undefined | ((effect: () => void | (() => void)) => void),
}));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useLayoutEffect(effect: () => void | (() => void), deps: readonly unknown[]) {
      if (timelineHooks.layoutEffect) timelineHooks.layoutEffect(effect);
      else react.useLayoutEffect(effect, deps);
    },
  };
});
afterEach(() => {
  timelineHooks.layoutEffect = undefined;
  vi.unstubAllGlobals();
});

const trip: Trip = {
  id: 'trip', name: 'Coast', start_date: '2026-12-01', end_date: '2026-12-07',
  budget_usd: null, created_by: 'a', created_at: '2026-11-30T12:00:00Z',
};
const row: TripEntry = {
  id: 'entry', trip_id: 'trip', title: 'Cabin', day_number: 3, end_day_number: 5, time: null,
  address: '12 Harbor Road', notes: 'Door code', cost_usd: null, is_stay: true, link: 'javascript:alert(1)',
  created_at: '2026-11-30T12:00:00Z', updated_at: '2026-11-30T12:00:00Z', created_by: 'a',
};
const actions = { onAdd: vi.fn(), onEdit: vi.fn() };

describe('Trip UI', () => {
  it('uses a four-column choice group with dates and Not sure for seven days, and defaults to the selected day', () => {
    const markup = renderToStaticMarkup(<TripEntryForm trip={trip} userId="a" day={4} onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(markup).toContain('class="trip-day-pills"');
    expect(markup.match(/type="radio"/g)).toHaveLength(8);
    expect(markup).toMatch(/checked=""[^>]*\/><span><span>Day 4<\/span><span[^>]*>12\/4<\/span><\/span>/);
    expect(markup.match(/Not sure/g)).toHaveLength(1);
    expect(markup).not.toContain('<select');
  });
  it('uses a dropdown from eight days onward and preserves an existing out-of-range day', () => {
    const markup = renderToStaticMarkup(<TripEntryForm trip={{ ...trip, start_date: '2026-12-27', end_date: '2027-01-03' }}
      userId="a" day={9} onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(markup).toContain('<select>');
    expect(markup).not.toContain('type="radio"');
    expect(markup).toContain('<option value="">Not sure</option>');
    expect(markup).toContain('<option value="1">Day 1 · 12/27</option>');
    expect(markup).toContain('<option value="8">Day 8 · 1/3</option>');
    expect(markup).toContain('<option value="9" selected="">Day 9 (outside trip)</option>');
    const shortened = renderToStaticMarkup(<TripEntryForm trip={trip} userId="a" day={9} onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(shortened).toContain('Day 9 is outside this trip.');
    expect(shortened).not.toContain('checked=""');
  });
  it('shows dates for both stay controls and a single Not sure option in each', () => {
    const form = (end_date: string) => renderToStaticMarkup(<TripEntryForm trip={{ ...trip, end_date }}
      userId="a" entry={row} onSaved={vi.fn()} onClose={vi.fn()} />);
    const seven = form('2026-12-07');
    expect(seven.match(/<span>12\/1<\/span>/g)).toHaveLength(2);
    expect(seven.match(/Not sure/g)).toHaveLength(2);
    const eight = form('2026-12-08');
    expect(eight.match(/<option value="1">Day 1 · 12\/1<\/option>/g)).toHaveLength(2);
    expect(eight.match(/<option value="">Not sure<\/option>/g)).toHaveLength(2);
  });
  it('exposes the primary stay address, notes, and directions immediately, and hides unsafe links', () => {
    const markup = renderToStaticMarkup(<TripStays trip={trip} entries={[row]} today="2026-12-03" {...actions} />);
    expect(markup).toContain('<h3>Cabin</h3>');
    expect(markup).toContain('aria-label="Stays"');
    expect(markup).toContain('Day 3 → 5');
    expect(markup).not.toContain('<h2>Stay</h2>');
    expect(markup).toContain('12 Harbor Road');
    expect(markup).toContain('Door code');
    expect(markup).toContain('Directions');
    expect(markup).not.toContain('<details');
    expect(markup).not.toContain('Open link');
    expect(markup).not.toContain('javascript:');
    expect(markup).not.toContain('>Delete<');
    const timeline = renderToStaticMarkup(<TripTimeline trip={trip} entries={[row]} today="2026-12-03" {...actions} />);
    expect(timeline).not.toContain('Cabin');
    expect(timeline).toContain('Not scheduled yet');
  });
  it('keeps missing and outside stay dates understandable', () => {
    const markup = renderToStaticMarkup(<TripStays trip={trip} entries={[{ ...row, day_number: null, end_day_number: 9 }]}
      today="2026-12-03" {...actions} />);
    expect(markup).toContain('Not sure → Day 9 (outside trip)');
    expect(markup).toContain('Check-in Not sure, check-out Day 9 (outside trip)');
  });
  it('keeps one add entry point with and without existing stays', () => {
    const render = (entries: TripEntry[]) =>
      renderToStaticMarkup(<TripStays trip={trip} entries={entries} today="2026-12-03" {...actions} />);
    expect(render([])).toBe('<button type="button">+ Add stay</button>');
    const markup = render([{ ...row, link: 'https://example.com/' }, { ...row, id: 'second', title: 'Inn' }]);
    expect(markup.match(/\+ Add stay/g)).toHaveLength(1);
    expect(markup).toContain('Other stays');
    expect(markup).toContain('class="trip-add-stay"');
    expect(markup).toContain('>Open link</a>');
  });
  it('remeasures days on width changes and when height crosses the sidebar breakpoint', () => {
    const sidebar = { matches: false };
    const viewport = Object.assign(new EventTarget(), {
      innerWidth: 834, innerHeight: 580, scrollY: 0, matchMedia: vi.fn(() => sidebar),
    });
    vi.stubGlobal('window', viewport);
    vi.stubGlobal('document', {});
    vi.stubGlobal('getComputedStyle', () => ({ rowGap: '8px' }));
    const getBoundingClientRect = vi.fn(() => ({ top: 240 }));
    const list = {
      getBoundingClientRect,
      querySelectorAll: () => Array.from({ length: 4 }, () => ({
        querySelector: (selector: string) => ({ offsetHeight: selector === '[data-day-header]' ? 44 : 80 }),
      })),
    };
    let measure!: () => void | (() => void);
    timelineHooks.layoutEffect = effect => { measure = effect; };
    function Timeline() {
      const tree = TripTimeline({ trip: { ...trip, end_date: '2026-12-03' }, entries: [], today: '2026-12-01' });
      if (!isValidElement<{ ref: { current: unknown } }>(tree)) throw new Error('Expected the timeline');
      tree.props.ref.current = list;
      return tree;
    }
    renderToStaticMarkup(<Timeline />);
    const cleanup = measure();
    expect(getBoundingClientRect).toHaveBeenCalledTimes(1);
    viewport.innerHeight = 595;
    viewport.dispatchEvent(new Event('resize'));
    expect(getBoundingClientRect).toHaveBeenCalledTimes(1);
    viewport.innerHeight = 600;
    sidebar.matches = true;
    viewport.dispatchEvent(new Event('resize'));
    expect(getBoundingClientRect).toHaveBeenCalledTimes(2);
    viewport.innerWidth = 744;
    viewport.dispatchEvent(new Event('resize'));
    expect(getBoundingClientRect).toHaveBeenCalledTimes(3);
    cleanup?.();
  });
  it('puts delete inside the edit form for stays and entries, not in the timeline', () => {
    const stayEditor = renderToStaticMarkup(<TripEntryForm trip={trip} userId="a" entry={row}
      onSaved={vi.fn()} onClose={vi.fn()} onDeleted={vi.fn()} />);
    expect(stayEditor).toContain('aria-label="Delete stay"');
    expect(stayEditor).not.toContain('aria-label="Confirm delete"');
    const entry = { ...row, is_stay: false };
    const entryEditor = renderToStaticMarkup(<TripEntryForm trip={trip} userId="a" entry={entry}
      onSaved={vi.fn()} onClose={vi.fn()} onDeleted={vi.fn()} />);
    expect(entryEditor).toContain('aria-label="Delete entry"');
    const timeline = renderToStaticMarkup(<TripTimeline trip={trip} entries={[entry]} today="2026-12-03" {...actions} />);
    expect(timeline).not.toContain('>Delete</button>');
  });
});
