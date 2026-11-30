import { describe, expect, it } from 'vitest';
import { budgetSummary, lowestOptions, optionCost, shippingDraftPatch } from './money';
import type { Budget, Item, List, Option } from './types';
const rates = { fx_cny_per_usd: 7.2, default_tax_rate: 8 } as List;
const option = (patch: Partial<Option> = {}): Option => ({ id: 'o', item_id: 'i', price: 100, currency: 'USD', tax_rate: null, shipping_amount: 10, shipping_currency: 'USD', ...patch } as Option);
const item = (patch: Partial<Item> = {}): Item => ({ id: 'i', chosen_option_id: 'o', quantity: 1, status: 'want', priority: 'want', actual_amount: null, actual_currency: null, ...patch } as Item);
const budget = (patch: Partial<Budget> = {}): Budget => ({ amount_usd: 600, forwarding_amount: null, forwarding_currency: null, forwarding_paid: false, ...patch } as Budget);
const items = [item({ id: 'a', chosen_option_id: 'a', priority: 'must' }), item({ id: 'b', chosen_option_id: 'b' }), item({ id: 'c', chosen_option_id: 'c', priority: 'if_deal' })];
const options = [300, 100, 95].map((price, i) => option({ id: items[i].id, item_id: items[i].id, price, tax_rate: 0, shipping_amount: 0 }));
function summary(forwarding: Partial<Budget> = {}, cny = false, returned = false) {
  return budgetSummary(items.map((i, n) => returned && n === 0 ? { ...i, status: 'returned' } : i), options.map((o, n) => cny && n === 0 ? { ...o, currency: 'CNY', price: 2160 } : o), budget(forwarding), rates);
}

describe('shipping currency changes', () => {
  it('converts in both directions and restores the original CNY amount on return', () => {
    const cny = { currency: 'CNY' as const, shipping_amount: 10, price: 99 };
    const usd = { ...cny, ...shippingDraftPatch(cny, { currency: 'USD' }, 7.2) };
    expect(usd).toMatchObject({ currency: 'USD', shipping_amount: 1.39, price: 99 });
    expect(shippingDraftPatch(usd, { currency: 'CNY' }, 7.2)).toMatchObject({ currency: 'CNY', shipping_amount: 10 });
    expect(shippingDraftPatch({ currency: 'USD', shipping_amount: 2.15 }, { currency: 'CNY' }, 7.25))
      .toMatchObject({ shipping_amount: 15.59 });
  });

  it('restores a small nonzero amount even if the converted amount rounds to zero', () => {
    const cny = { currency: 'CNY' as const, shipping_amount: 0.01 };
    const usd = { ...cny, ...shippingDraftPatch(cny, { currency: 'USD' }, 7.2) };
    expect(usd.shipping_amount).toBe(0);
    expect(shippingDraftPatch(usd, { currency: 'CNY' }, 7.2).shipping_amount).toBe(0.01);
  });

  it('uses a manually entered shipping amount as the new basis', () => {
    const cny = { currency: 'CNY' as const, shipping_amount: 10 };
    const usd = { ...cny, ...shippingDraftPatch(cny, { currency: 'USD' }, 7.2) };
    const edited = { ...usd, ...shippingDraftPatch(usd, { shipping_amount: 2 }, 7.2) };
    expect(shippingDraftPatch(edited, { currency: 'CNY' }, 7.2).shipping_amount).toBe(14.4);
  });

  it.each([
    [null, 7.2], [0, 7.2], [10, 0], [10, -7.2], [10, NaN], [10, Infinity],
  ] as const)('keeps shipping %s when switching at a rate of %s', (shipping_amount, fx) => {
    const draft = { currency: 'CNY' as const, shipping_amount, price: 99 };
    expect({ ...draft, ...shippingDraftPatch(draft, { currency: 'USD' }, fx) })
      .toMatchObject({ currency: 'USD', shipping_amount, price: 99 });
  });
});

it('ignores store shipping for in-person purchases without losing the saved amount', () => {
  const saved = option({ channel: 'in_person', shipping_amount: 10 });
  expect(optionCost(saved, 1, rates)).toBeCloseTo(108);
  expect(optionCost({ ...saved, channel: 'online' }, 1, rates)).toBeCloseTo(118);
});

describe('budget summary edge cases', () => {
  it('counts actual spending on arrived items', () => {
    const arrived = item({ status: 'arrived', actual_amount: 360, actual_currency: 'CNY' });
    expect(budgetSummary([arrived], [option()], budget(), rates))
      .toMatchObject({ spent: 50, expected: 0, ifDeal: 0, remaining: 550 });
  });

  it('puts actual spending for an if-deal item outside the main budget', () => {
    const deal = item({ status: 'ordered', priority: 'if_deal', actual_amount: 42, actual_currency: 'USD' });
    expect(budgetSummary([deal], [option()], budget(), rates))
      .toMatchObject({ spent: 0, expected: 0, ifDeal: 42, remaining: 600 });
  });

  it('counts zero actual spending without falling back to the estimate', () => {
    const free = item({ status: 'arrived', actual_amount: 0, actual_currency: 'USD' });
    expect(budgetSummary([free], [option()], budget(), rates))
      .toMatchObject({ spent: 0, expected: 0, remaining: 600 });
  });

  it('computes totals with a zero budget and no forwarding when the budget is absent', () => {
    const cny = option({ currency: 'CNY', price: 72, shipping_amount: 0 });
    expect(budgetSummary([item()], [cny], undefined, rates)).toEqual({
      spent: 0, expected: 10, ifDeal: 0, unchosen: 0, unpriced: 0, remaining: -10, forwarding: 0,
    });
  });

  it('counts an option belonging to another item as unchosen', () => {
    expect(budgetSummary([item()], [option({ item_id: 'another-item' })], budget(), rates))
      .toMatchObject({ unchosen: 1, unpriced: 0, expected: 0, remaining: 600 });
  });
});

describe('F examples', () => {
  it('例 1: USD default tax and shipping', () => expect(optionCost(option(), 1, rates)).toBeCloseTo(118));
  it('例 2: CNY price and shipping have no tax', () => expect(optionCost(option({ price: 720, currency: 'CNY', shipping_amount: 72, shipping_currency: 'CNY' }), 1, rates)).toBeCloseTo(110));
  it('例 3: explicit zero tax overrides default', () => expect(optionCost(option({ price: 50, tax_rate: 0, shipping_amount: null }), 1, rates)).toBe(50));
  it('例 4: shipping follows the price currency, not the stored shipping_currency', () => expect(optionCost(option({ shipping_amount: 36, shipping_currency: 'CNY' }), 1, rates)).toBeCloseTo(144));
  it('例 5: quantity does not multiply shipping', () => expect(optionCost(option(), 2, rates)).toBeCloseTo(226));
  it.each(['cancelled', 'returned'] as const)('例 6: %s contributes zero', status => { const s = budgetSummary([item({ status })], [option()], budget(), rates); expect(s.spent + s.expected).toBe(0); });
  it('例 7: ordered uses actual CNY amount', () => { const s = budgetSummary([item({ status: 'ordered', actual_amount: 360, actual_currency: 'CNY' })], [option()], budget(), rates); expect(s.spent).toBe(50); expect(s.expected).toBe(0); });
  it('例 8: ordered without actual uses estimate', () => expect(budgetSummary([item({ status: 'ordered' })], [option()], budget(), rates).expected).toBeCloseTo(118));
  it('例 9: unchosen is counted and contributes no estimate', () => { const s = budgetSummary([item({ chosen_option_id: null })], [option()], budget(), rates); expect(s.unchosen).toBe(1); expect(s.expected).toBe(0); });
  it('例 10: if_deal stays outside main remaining', () => { expect(summary().remaining).toBe(200); expect(summary().ifDeal).toBe(95); });
  it('例 11: Lowest selects 85.5 rather than 90', () => expect(lowestOptions([option({ id: 'a', price: 90, tax_rate: 0, shipping_amount: 0 }), option({ id: 'b', price: 85.5, tax_rate: 0, shipping_amount: 0 })], 1, rates)).toEqual(['b']));
  it('does not select a Lowest option when there is no comparison', () => {
    expect(lowestOptions([], 1, rates)).toEqual([]);
    expect(lowestOptions([option()], 1, rates)).toEqual([]);  });
  it('例 12: unpaid CNY forwarding adds 50 to expected', () => { const s = summary({ forwarding_amount: 360, forwarding_currency: 'CNY' }, true); expect(s.expected).toBe(450); expect(s.remaining).toBe(150); });
  it('例 13: paid forwarding adds 60 to spent', () => { const s = summary({ forwarding_amount: 432, forwarding_currency: 'CNY', forwarding_paid: true }, true); expect(s.spent).toBe(60); expect(s.expected).toBe(400); expect(s.remaining).toBe(140); });
  it('例 14: unpaid forwarding ignored for all USD options', () => expect(summary({ forwarding_amount: 360, forwarding_currency: 'CNY' }).remaining).toBe(200));
  it('例 15: paid forwarding survives returned CNY item', () => { const s = summary({ forwarding_amount: 432, forwarding_currency: 'CNY', forwarding_paid: true }, true, true); expect(s.spent).toBe(60); expect(s.expected).toBe(100); expect(s.remaining).toBe(440); });
  it('例 16: a chosen option with no price is not counted and is flagged', () => { const s = budgetSummary([item()], [option({ price: 0, shipping_amount: 10 })], budget(), rates); expect(s.unpriced).toBe(1); expect(s.expected).toBe(0); expect(s.remaining).toBe(600); });
  it('例 16b: an option with no price is never Lowest', () => expect(lowestOptions([option({ id: 'a', price: 0, shipping_amount: 0 }), option({ id: 'b', price: 80, tax_rate: 0, shipping_amount: 0 })], 1, rates)).toEqual(['b']));
  it('例 16c: ordered with an actual amount is not flagged as missing a price', () => { const s = budgetSummary([item({ status: 'ordered', actual_amount: 50, actual_currency: 'USD' })], [option({ price: 0 })], budget(), rates); expect(s.unpriced).toBe(0); expect(s.spent).toBe(50); });
  it('compares quantity and shipping, includes ties, keeps internal precision', () => { expect(lowestOptions([option({ id: 'a', price: 50, tax_rate: 0, shipping_amount: 0 }), option({ id: 'b', price: 40, tax_rate: 0, shipping_amount: 20 })], 2, rates)).toEqual(['a', 'b']); expect(optionCost(option({ price: 1, currency: 'CNY', shipping_amount: 0 }), 3, rates)).toBeCloseTo(3 / 7.2, 12); });
});
