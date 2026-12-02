import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ItemCollection } from './ItemCollection';
import { StatusTag } from './ItemLabels';
import type { Item, List, Option, Photo } from '../lib/types';

it('labels every status and hides the Arrived checkmark from assistive technology', () => {
  for (const [status, label] of [
    ['want', 'To buy'], ['ordered', 'Ordered'], ['arrived', 'Arrived'], ['cancelled', 'Cancelled'], ['returned', 'Returned'],
  ] as const) {
    const html = renderToStaticMarkup(<StatusTag status={status} />);
    expect(html).toContain(`data-status="${status}"`);
    expect(html).toContain(`>${label}</span>`);
    if (status === 'arrived') expect(html).toContain('<span aria-hidden="true">✓ </span>');
    else expect(html).not.toContain('✓');
  }
});

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, active: false }));
const mocks = vi.hoisted(() => ({ usePhotoUrls: vi.fn() }));

// Exercise real event handlers in Node, using server rendering to inspect each result.
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState(initial: unknown) {
      if (!hooks.active) return react.useState(initial);
      const slot = hooks.index++;
      if (!(slot in hooks.state)) hooks.state[slot] = typeof initial === 'function' ? initial() : initial;
      return [hooks.state[slot], (value: unknown) => { hooks.state[slot] = value; }];
    },
  };
});
vi.mock('motion/react', async importOriginal => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get(target, property, receiver) {
        if (property === 'tr') return ({ children }: import('react').ComponentProps<'tr'>) => <tr>{children}</tr>;
        return Reflect.get(target, property, receiver);
      },
    }),
  };
});
vi.mock('./Photos', async importOriginal => ({
  ...await importOriginal<typeof import('./Photos')>(),
  usePhotoUrls: mocks.usePhotoUrls,
}));

const date = '2026-11-21T12:00:00Z';
const list: List = { id: 'sale', name: 'Sale', fx_cny_per_usd: 7, default_tax_rate: 10, created_at: date, created_by: 'alex' };
const item: Item = {
  id: 'lamp', list_id: list.id, name: 'Desk lamp', owner_id: 'alex', priority: 'must', quantity: 1, status: 'want',
  coupon_code: null, deadline: null, notes: null, chosen_option_id: null, actual_amount: null,
  actual_currency: null, main_photo_id: null, created_at: date, updated_at: date,
};
const partnerItem: Item = { ...item, id: 'coat', name: 'Winter coat', owner_id: 'sam', status: 'ordered' };
const owners = {
  me: { user_id: 'alex', display_name: 'Alex', animal: 'bunny' as const, color: '#E9A6AF' },
  partner: { user_id: 'sam', display_name: 'Sam', animal: 'cat' as const, color: '#D9AE72' },
};
const props = { items: [item, partnerItem], photos: [], options: [], list, storageKey: 'mine', emptyMessage: 'No wishes here' };
const stored = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => stored.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => { stored.set(key, value); }),
};

function render(overrides: Partial<Parameters<typeof ItemCollection>[0]> = {}) {
  hooks.index = 0;
  hooks.active = true;
  try {
    return ItemCollection({ ...props, ...overrides });
  } finally {
    hooks.active = false;
  }
}

function html(tree: ReactNode) {
  return renderToStaticMarkup(<MemoryRouter>{tree}</MemoryRouter>);
}

function find<Props>(tree: ReactNode, type: string, predicate: (props: Props) => boolean): Props | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<Props & { children?: ReactNode }>(child)) continue;
    if (child.type === type && predicate(child.props)) return child.props;
    const nested = find(child.props.children, type, predicate);
    if (nested) return nested;
  }
}

function press(tree: ReactNode, label: string) {
  find<{ children: ReactNode; 'aria-label'?: string; onClick: () => void }>(tree, 'button', props => (props['aria-label'] ?? props.children) === label)!.onClick();
}

function selectSort(tree: ReactNode, value: string) {
  find<{ onChange: (event: { target: { value: string } }) => void }>(tree, 'select', () => true)!.onChange({ target: { value } });
}

beforeEach(() => {
  hooks.state.length = 0;
  stored.clear();
  storage.getItem.mockClear();
  storage.setItem.mockClear();
  mocks.usePhotoUrls.mockReset().mockReturnValue({ urls: new Map() });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => vi.unstubAllGlobals());

it('stores view and sort settings for this page and restores them on remount', () => {
  press(render(), 'Table');
  expect(storage.setItem).toHaveBeenLastCalledWith('mine', '{"view":"table","sort":"added","direction":"desc"}');
  selectSort(render(), 'name');
  press(render(), 'Sort ascending');
  expect(storage.setItem).toHaveBeenLastCalledWith('mine', '{"view":"table","sort":"name","direction":"desc"}');

  hooks.state.length = 0;
  const restored = html(render());
  expect(restored).toContain('<table');
  expect(restored).toContain('<option value="name" selected="">');
  expect(restored.indexOf('Winter coat')).toBeLessThan(restored.indexOf('Desk lamp'));

  hooks.state.length = 0;
  expect(html(render({ storageKey: 'partner' }))).toContain('class="item-cards"');
});

it('renders defaults if storage is blocked and switching still works with writes blocked', () => {
  vi.stubGlobal('localStorage', {
    getItem() { throw new Error('Storage disabled'); },
    setItem() { throw new Error('Storage disabled'); },
  });
  const initial = render();
  expect(html(initial)).toContain('class="item-cards"');
  expect(html(initial)).toContain('<option value="added" selected="">');
  press(initial, 'Table');
  expect(html(render())).toContain('<table');
});

it('shows the result count and lets users clear filters that exclude all wishes', () => {
  press(render(), 'Returned');
  const filtered = render();
  expect(html(filtered)).toContain('0 of 2');
  expect(html(filtered)).toContain('No wishes match these filters.');
  expect(html(filtered)).not.toContain('Desk lamp');
  press(filtered, 'Clear filters');
  expect(html(render())).toContain('2 of 2');
  expect(html(render())).toContain('Desk lamp');
  expect(storage.setItem).not.toHaveBeenCalled();

  press(render(), 'Returned');
  hooks.state.length = 0;
  expect(html(render())).toContain('2 of 2');
});

it('shows owners on Together cards and in each table row, with a working owner filter', () => {
  const together = () => render({ owners });
  expect(html(together()).match(/class="item-owner"/g)).toHaveLength(2);
  press(together(), 'Table');
  const table = html(together());
  expect(table).toContain('<th scope="col">Owner</th>');
  const rows = table.match(/<tbody>(.*?)<\/tbody>/)?.[1].match(/<tr>.*?<\/tr>/g);
  expect(rows).toHaveLength(2);
  expect(rows?.[0]).toMatch(/Desk lamp.*?class="item-owner".*?Alex/);
  expect(rows?.[1]).toMatch(/Winter coat.*?class="item-owner".*?Sam/);
  press(together(), 'Sam');
  const filtered = html(together());
  expect(filtered).toContain('1 of 2');
  expect(filtered).toContain('Winter coat');
  expect(filtered).not.toContain('Desk lamp');
  press(together(), 'All');
  expect(html(together())).toContain('2 of 2');
});

it('omits owners on Mine cards and table rows', () => {
  const mine = () => render({ items: [item] });
  expect(html(mine())).not.toContain('class="item-owner"');
  press(mine(), 'Table');
  expect(html(mine())).not.toContain('<th scope="col">Owner</th>');
  expect(html(mine())).not.toContain('class="item-owner"');
});

it('renders other people’s cards as detail links without edit controls', () => {
  const card = html(render({ owners })).match(/<article class="wish-card"[^>]*>.*?<\/article>/g)
    ?.find(article => /<a class="wish-card-link"[^>]*href="\/shopping\/items\/coat"/.test(article));
  expect(card).toContain('Winter coat');
  expect(card).not.toMatch(/<button|<input|<form|<select|<textarea/);
});

it('uses thumbnail paths, picks the main photo first, and keeps paths stable across filtering and sorting', () => {
  function photo(id: string, wish: Item): Photo {
    return {
      id, item_id: wish.id, option_id: null, owner_id: wish.owner_id, path_full: `${id}-full.jpg`,
      path_thumb: `${id}-thumb.jpg`, width: 100, height: 1000, created_at: date,
    };
  }
  const photos = [photo('lamp-first', item), photo('lamp-main', item), photo('coat-first', partnerItem), photo('coat-extra', partnerItem)];
  const thumbs = ['lamp-main-thumb.jpg', 'coat-first-thumb.jpg'];
  mocks.usePhotoUrls.mockReturnValue({ urls: new Map(thumbs.map(path => [path, `/${path}`])) });
  const collection = () => render({ items: [{ ...item, main_photo_id: 'lamp-main' }, partnerItem], photos });
  const initial = html(collection());
  expect(initial).toContain('src="/lamp-main-thumb.jpg"');
  expect(initial).toContain('src="/coat-first-thumb.jpg"');
  expect(initial).not.toContain('-full.jpg');
  selectSort(collection(), 'name');
  press(collection(), 'Ordered');
  expect(html(collection())).not.toContain('src="/lamp-main-thumb.jpg"');
  for (const [paths] of mocks.usePhotoUrls.mock.calls) expect(paths).toEqual(thumbs);
});

it('shares the same chosen-price text across views and sorts by USD cost including tax and shipping', () => {
  const priced: Option = {
    id: 'usd', item_id: item.id, variant: null, store: null, price: 10, currency: 'USD', url: null, channel: 'online',
    address: null, map_url: null, hours_note: null, tax_rate: null, shipping_amount: 5, shipping_currency: 'USD',
    price_checked_at: date, created_at: date,
  };
  const cny = { ...priced, id: 'cny', item_id: partnerItem.id, price: 98, currency: 'CNY' as const, shipping_amount: null };
  const unpriced = { ...priced, id: 'zero', item_id: 'hat', price: 0 };
  const collection = () => render({
    items: [{ ...item, chosen_option_id: priced.id }, { ...partnerItem, chosen_option_id: cny.id },
      { ...item, id: 'hat', name: 'Hat', chosen_option_id: unpriced.id }, { ...item, id: 'bag', name: 'Bag' }],
    options: [priced, cny, unpriced],
  });
  selectSort(collection(), 'price');
  for (const view of ['Cards', 'Table']) {
    press(collection(), view);
    const markup = html(collection());
    expect(markup).toContain('¥98.00 ≈ $14.00');
    expect(markup).toContain('$16.00');
    expect(markup).toContain('Add a price');
    expect(markup).toMatch(/<a class="price-link" href="\/shopping\/items\/bag#price"[^>]*>Add a price<\/a>/);
    expect(markup.indexOf('Winter coat')).toBeLessThan(markup.indexOf('Desk lamp'));
    expect(markup.indexOf('Desk lamp')).toBeLessThan(markup.indexOf('Add a price'));
  }
});

it('shows only the latest note by somebody else, with a 40-character preview and nonzero reaction totals', () => {
  const note = { id: 'old', item_id: item.id, author_id: owners.partner.user_id, created_at: date, body: 'Previous note' };
  const newest = { ...note, id: 'new', created_at: '2026-11-22T12:00:00Z', body: `${'\u5b57'.repeat(39)}more text` };
  const social = {
    comments: [
      newest, note,
      { ...note, id: 'mine', author_id: owners.me.user_id, created_at: '2026-11-23T12:00:00Z', body: 'My newer note' },
    ],
    reactions: [
      { item_id: item.id, user_id: owners.me.user_id, emoji: 'heart' as const, created_at: date },
      { item_id: item.id, user_id: owners.partner.user_id, emoji: 'love' as const, created_at: date },
    ],
  };
  for (const pageOwners of [undefined, owners]) {
    const cards = html(render({ social, people: owners, owners: pageOwners }));
    expect(cards.match(/class="card-note"/g)).toHaveLength(1);
    expect(cards).toMatch(/class="card-note".*?cat avatar/);
    expect(cards).toContain(`${'\u5b57'.repeat(39)}…`);
    for (const hidden of ['more text', 'Previous note', 'My newer note', '😐', '👎']) expect(cards).not.toContain(hidden);
    expect(cards).toContain('❤️ 1');
    expect(cards).toContain('🔥 1');
    expect(cards.match(/class="card-reactions"/g)).toHaveLength(1);
  }

  const afterDeletion = html(render({ social: { ...social, comments: social.comments.slice(1) }, people: owners }));
  expect(afterDeletion).toContain('Previous note');
});

it('shows all note counts in the table, blanks the zero counts and omits reaction or note text', () => {
  const social = {
    comments: [
      { id: '1', item_id: item.id, author_id: 'alex', body: 'My table note', created_at: date },
      { id: '2', item_id: item.id, author_id: 'sam', body: 'Their table note', created_at: date },
    ],
    reactions: [{ item_id: item.id, user_id: owners.me.user_id, emoji: 'heart' as const, created_at: date }],
  };
  const collection = () => render({ social, people: owners });
  press(collection(), 'Table');
  const table = html(collection());
  expect(table).toContain('<th scope="col" class="item-note-count" aria-label="Comments"><span aria-hidden="true">💬</span></th>');
  expect(table).toContain('<td class="item-note-count">2</td>');
  expect(table).toContain('<td class="item-note-count"></td>');
  expect(table).not.toContain('table note');
  expect(table).not.toContain('❤️');
});
