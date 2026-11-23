import { expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
vi.mock('motion/react', async importOriginal => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get(target, property, receiver) {
        if (property === 'article') return ({ children, className }: import('react').ComponentProps<'article'>) => <article className={className}>{children}</article>;
        return Reflect.get(target, property, receiver);
      },
    }),
  };
});
vi.mock('../lib/supabase', () => ({ supabase: null }));
import { BudgetPanel, ItemDetail } from './Notebook';
import { ActivityForm } from './ShoppingForms';
import type { Budget, Item, List, Option } from '../lib/types';
const list = { id: 'l', name: 'Black Friday', fx_cny_per_usd: 7.2, default_tax_rate: 8, created_by: 'a' } as List;
const item = { id: 'i', list_id: 'l', owner_id: 'a', name: 'Coat', priority: 'want', quantity: 2, status: 'ordered', chosen_option_id: 'o', coupon_code: 'SALE', deadline: '2026-11-27', notes: 'Warm lining', actual_amount: 360, actual_currency: 'CNY' } as Item;
const option = { id: 'o', item_id: 'i', variant: 'Blue', store: 'Taobao', price: 720, currency: 'CNY', channel: 'in_person', address: '123 Main St', map_url: 'https://example.com/map', hours_note: '9–5', url: 'https://m.tb.cn/example', tax_rate: null, shipping_amount: 72, shipping_currency: 'CNY', price_checked_at: '2020-01-01T00:00:00Z' } as Option;
const renderDetail = (owner: boolean, opts = [option]) => renderToString(<MemoryRouter><ItemDetail item={item} list={list} options={opts} owner={owner} refresh={async () => {}} onDeleted={async () => {}} /></MemoryRouter>).replace(/<!--.*?-->/g, '');
it('renders partner details with no editing controls or forms', () => {
  const html = renderDetail(false);
  for (const tag of ['<input', '<textarea', '<select', '<button', '<form']) expect(html).not.toContain(tag);
  for (const text of ['Warm lining', 'CNY 360.00', 'Blue', 'Taobao', '123 Main St', '9–5', 'Chosen', 'Price may have changed', 'Open product link']) expect(html).toContain(text);
  for (const text of ['Coupon code', 'SALE', 'Deadline', '2026-11-27', 'Lowest']) expect(html).not.toContain(text);
});
it('renders owner editing controls and inline deletion entry points', () => { const html = renderDetail(true); for (const text of ['Save item', 'Chosen ✓', 'Edit', 'Add a store', 'Delete item', 'Remove']) expect(html).toContain(text); });
it('includes Talk about it for both item owners and partners', () => {
  const people = {
    me: { user_id: 'a', display_name: 'Alice', animal: 'bunny' as const, color: '#E9A6AF' },
    partner: { user_id: 'b', display_name: 'Bob', animal: 'bear' as const, color: '#B8A1CB' },
  };
  for (const owner of [true, false]) {
    const wish = { ...item, owner_id: owner ? 'a' : 'b' };
    const html = renderToString(<MemoryRouter><ItemDetail item={wish} list={list} options={[]} people={people}
      owner={owner} refresh={async () => {}} onDeleted={async () => {}} /></MemoryRouter>);
    expect(html).toContain('Talk about it');
    expect(html).toContain('aria-label="Want it badly"');
    expect(html).toContain('Write a note');
    if (!owner) expect(html).not.toContain('Save item');
  }
});
it('freshly checked prices have no stale-price label', () => expect(renderDetail(false, [{ ...option, price_checked_at: new Date().toISOString() }])).not.toContain('Price may have changed'));
it('renders separate store titles and variants, a price-check timestamp, and only set tax and shipping', () => {
  const stamp = new Date().toISOString();
  const html = renderDetail(false, [
    { ...option, store: null, url: 'https://www.amazon.com/product', currency: 'USD', tax_rate: 11, shipping_amount: 0, price_checked_at: stamp },
    { ...option, id: 'other', store: null, url: null, shipping_amount: null },
  ]);
  expect(html).toContain('<h3>amazon.com</h3><p class="option-variant">Blue</p>');
  expect(html).toContain('<h3>Store</h3>');
  expect(html).toContain('11% tax · Free shipping');
  expect(html).toContain(`<time dateTime="${stamp}" title="${new Date(stamp).toLocaleString()}">just now</time>`);
  expect(html.match(/>Lowest</g)).toHaveLength(1);
  expect(html.match(/shipping/g)).toHaveLength(1);
  expect(renderDetail(false, [{ ...option, shipping_amount: 5, shipping_currency: 'USD' }])).toContain('$5.00 shipping / order');
});
it('missing partner budget renders No budget yet', () => expect(renderToString(<BudgetPanel items={[]} options={[]} list={list} />)).toContain('Set your budget'));
it('only creator has activity deletion and forwarding is conditional', () => {
  const html = (userId: string, showForwarding: boolean) => renderToString(<ActivityForm userId={userId} list={list} showForwarding={showForwarding} onSaved={async () => {}} />).replace(/<!--.*?-->/g, '');
  expect(html('a', false)).toContain('Delete activity'); expect(html('b', false)).not.toContain('Delete activity'); expect(html('a', false)).not.toContain('Shipping from China'); expect(html('a', true)).toContain('Shipping from China');
});
it('paid forwarding and actual spent are visible in summary', () => { const budget = { amount_usd: 600, forwarding_amount: 432, forwarding_currency: 'CNY', forwarding_paid: true } as Budget; const html = renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />); expect(html).toContain('$110.00'); expect(html).toContain('Paid'); expect(html).toContain('$490.00'); });

it('shows an accessible progress bar and the amount over budget', () => {
  const budget = { amount_usd: 40, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false } as Budget;
  const html = renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />).replace(/<!--.*?-->/g, '');
  expect(html).toContain('role="progressbar"');
  expect(html).toContain('aria-label="Spent and planned $50.00 of $40.00"');
  expect(html).toContain('aria-valuemax="40"');
  expect(html).toContain('aria-valuenow="40"');
  expect(html).toContain('Over by $10.00');
});

it('does not show a progress bar when the budget is absent or zero', () => {
  const zero = { amount_usd: 0, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false } as Budget;
  for (const budget of [undefined, zero]) {
    expect(renderToString(<BudgetPanel items={[item]} options={[option]} budget={budget} list={list} />)).not.toContain('role="progressbar"');
  }
});

it('uses the first-activity title only when no activities exist', () => {
  const form = (hasActivities: boolean) => renderToString(<ActivityForm hasActivities={hasActivities} userId="a" onSaved={async () => {}} />);
  expect(form(false)).toContain('<h1>Start your first activity</h1>');
  expect(form(true)).toContain('<h1>New activity</h1>');
});

it('defaults a new activity to the latest exchange rate', () => {
  const html = renderToString(<ActivityForm hasActivities defaultFx={7.25} userId="a" onSaved={async () => {}} />);
  expect(html.match(/<input[^>]+name="fx"[^>]*>/)?.[0]).toContain('value="7.25"');
});

const itemPhoto = { id: 'photo', item_id: item.id, option_id: null, owner_id: item.owner_id, path_full: 'photo-full.jpg', path_thumb: 'photo-thumb.jpg', width: 1200, height: 2400, created_at: '' };
function renderPhotoDetail(owner: boolean) {
  return renderToString(<MemoryRouter><ItemDetail item={item} list={list} options={[option]} photos={[itemPhoto]} owner={owner} refresh={async () => {}} onDeleted={async () => {}} /></MemoryRouter>);
}
it('renders photo controls once for the owner, in the item photo section', () => {
  const html = renderPhotoDetail(true);
  expect(html.match(/accept="image\/\*" multiple/g)).toHaveLength(1);
  expect(html.match(/>Add photo</g)).toHaveLength(1);
  expect(html.match(/>Set as main</g)).toHaveLength(1);
  expect(html.match(/aria-label="Delete photo"/g)).toHaveLength(1);
  const optionCard = html.match(/<article class="option-card">.*?<\/article>/)?.[0];
  expect(optionCard).toContain('Remove');
  expect(optionCard).not.toContain('photo-gallery');
});
it('lets the partner open the item photo without rendering photo write controls', () => {
  const html = renderPhotoDetail(false);
  expect(html.match(/aria-label="View photo 1 of Coat"/g)).toHaveLength(1);
  for (const control of ['accept="image/', 'Add photo', 'Set as main', 'Delete photo']) expect(html).not.toContain(control);
});
