import type { Budget, Currency, Item, List, Option } from './types';
type Rates = Pick<List, 'fx_cny_per_usd' | 'default_tax_rate'>;
export const dollars = (amount: number, currency: Currency, fx: number) => currency === 'CNY' ? amount / fx : amount;
export const formatUSD = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

type Shipping = Pick<Option, 'currency' | 'shipping_amount'>;

export function shippingDraftPatch<T extends Partial<Shipping>>(
  draft: Shipping & { shippingBasis?: Shipping }, patch: T, fx: number,
): T & { shippingBasis?: Shipping; shipping_amount?: number | null } {
  if ('shipping_amount' in patch) return { ...patch, shippingBasis: undefined };
  if (!patch.currency || patch.currency === draft.currency || !Number.isFinite(fx) || fx <= 0) return patch;
  // Keep the amount before the first switch so a rounded display value never becomes the conversion basis.
  const shippingBasis = draft.shippingBasis ?? { currency: draft.currency, shipping_amount: draft.shipping_amount };
  const { currency, shipping_amount } = shippingBasis;
  if (shipping_amount == null) return patch;
  if (patch.currency === currency) return { ...patch, shippingBasis, shipping_amount };
  const converted = currency === 'CNY' ? shipping_amount / fx : shipping_amount * fx;
  return { ...patch, shippingBasis, shipping_amount: Math.round(converted * (1 + Number.EPSILON) * 100) / 100 };
}

// In-person purchases have no store shipping. A saved amount is kept, so switching back to online restores it.
export const storeShipping = (option: Pick<Option, 'channel' | 'shipping_amount'>) => option.channel === 'in_person' ? null : option.shipping_amount;

export function optionCost(option: Option, quantity: number, rates: Rates) {
  const unit = option.currency === 'CNY' ? option.price / rates.fx_cny_per_usd : option.price * (1 + (option.tax_rate ?? rates.default_tax_rate) / 100);
  return unit * quantity + dollars(storeShipping(option) ?? 0, option.currency, rates.fx_cny_per_usd);
}
// A price of 0 means "link saved, price not entered yet" (options.price is NOT NULL in the database). Such options never count toward budgets or Lowest.
export const hasPrice = (option: Option) => option.price > 0;
export function lowestOptions(options: Option[], quantity: number, rates: Rates): string[] {
  if (options.length < 2) return [];
  const priced = options.filter(hasPrice);
  const costs = priced.map(o => optionCost(o, quantity, rates));
  const lowest = Math.min(...costs);
  return priced.filter((_, i) => Math.abs(costs[i] - lowest) < 1e-9).map(o => o.id);
}
export function hasCnyItems(items: Item[], options: Option[]) {
  return items.some(i => !['cancelled', 'returned'].includes(i.status) && options.some(o => o.id === i.chosen_option_id && o.item_id === i.id && o.currency === 'CNY'));
}
export function budgetSummary(items: Item[], options: Option[], budget: Budget | undefined, rates: Rates) {
  let spent = 0, expected = 0, ifDeal = 0, unchosen = 0, unpriced = 0;
  for (const item of items) {
    if (['cancelled', 'returned'].includes(item.status)) continue;
    const option = options.find(o => o.id === item.chosen_option_id && o.item_id === item.id);
    if (!option) unchosen++;
    const actual = ['ordered', 'arrived'].includes(item.status) && item.actual_amount !== null && item.actual_currency !== null;
    if (option && !hasPrice(option) && !actual) unpriced++;
    const amount = actual ? dollars(item.actual_amount!, item.actual_currency!, rates.fx_cny_per_usd) : option && hasPrice(option) ? optionCost(option, item.quantity, rates) : 0;
    if (item.priority === 'if_deal') ifDeal += amount;
    else if (actual) spent += amount;
    else expected += amount;
  }
  const forwarding = budget?.forwarding_amount != null && budget.forwarding_currency ? dollars(budget.forwarding_amount, budget.forwarding_currency, rates.fx_cny_per_usd) : 0;
  const forwardingIncluded = !!budget?.forwarding_paid || hasCnyItems(items, options);
  if (forwardingIncluded) {
    if (budget?.forwarding_paid) spent += forwarding;
    else expected += forwarding;
  }
  return { spent, expected, ifDeal, unchosen, unpriced, remaining: (budget?.amount_usd ?? 0) - spent - expected, forwarding: forwardingIncluded ? forwarding : 0 };
}
