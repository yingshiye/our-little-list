import type { Currency, Option } from './types';
const stores: [string[], string, Currency][] = [
  [['taobao.com', 'm.tb.cn', 'e.tb.cn'], 'Taobao', 'CNY'], [['tmall.com'], 'Tmall', 'CNY'], [['jd.com'], 'JD', 'CNY'],
  [['amazon.com', 'a.co', 'amzn.to'], 'Amazon', 'USD'],
  ...Object.entries({ 'bestbuy.com': 'Best Buy', 'target.com': 'Target', 'walmart.com': 'Walmart', 'costco.com': 'Costco', 'nordstrom.com': 'Nordstrom', 'sephora.com': 'Sephora', 'ulta.com': 'Ulta', 'uniqlo.com': 'Uniqlo', 'zara.com': 'Zara', 'apple.com': 'Apple' }).map(([domain, name]): [string[], string, Currency] => [[domain], name, 'USD']),
];
export function extractShare(text: string) {
  const standalone = safeUrl(text);
  if (standalone) return { url: standalone, name: '' };
  const match = /https?:\/\/[^\s<>"'\u3010\u3011]+/i.exec(text);
  // Real Taobao/Tmall shares put the product name in CJK corner brackets AFTER the link; prefer it. Otherwise use the text before the link, minus a bare platform label (the escapes below spell Taobao, Tmall, JD and Pinduoduo, plus CJK brackets and punctuation).
  const quoted = /[\u300c\u300e]([^\u300d\u300f]+)[\u300d\u300f]/.exec(text)?.[1]?.replace(/\s+/g, ' ').trim();
  const before = match ? text.slice(0, match.index).replace(/\u3010(\u6dd8\u5b9d|\u5929\u732b|\u4eac\u4e1c|\u62fc\u591a\u591a)\u3011/g, ' ').replace(/[\u3010\u3011]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  const url = match && safeUrl(match[0].replace(/[\uff0c\u3002\uff1b\uff01\u3001\uff09)\],;!?]+$/u, ''));
  return { url: url || '', name: url ? quoted || before : '' };
}
function httpUrl(value: string | null) {
  const text = value?.trim();
  if (!text || /[\s\\]/u.test(text)) return undefined;
  const hasScheme = /^https?:\/\/[^/?#]/i.test(text);
  const bareDomain = /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[\p{L}](?:[\p{L}\d-]*[\p{L}\d])?(?::\d+)?(?:[/?#]|$)/u;
  if (!hasScheme && !bareDomain.test(text)) return undefined;
  try { return new URL(hasScheme ? text : `https://${text}`); } catch { return undefined; }
}
export function safeUrl(value: string | null): string | undefined {
  return httpUrl(value)?.href;
}
function storeDomain(value: string | null) {
  return httpUrl(value)?.hostname.replace(/^www\./, '') ?? '';
}
export function detectStore(value: string): { store: string; currency: Currency } {
  const host = storeDomain(value);
  const found = stores.find(([domains]) => domains.some(domain => host === domain || host.endsWith(`.${domain}`)));
  return { store: found?.[1] ?? host, currency: found?.[2] ?? 'USD' };
}

export function storeTitle({ store, url }: Pick<Option, 'store' | 'url'>) {
  return store?.trim() || storeDomain(url) || 'Store';
}

function storeKey(store: string | null) {
  return store?.trim().toLowerCase() ?? '';
}

export function storeNames(options: readonly Option[]) {
  const names = new Map<string, string>();
  for (const { store } of options) {
    const name = store?.trim();
    if (name && !names.has(storeKey(name))) names.set(storeKey(name), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

export function latestStoreOption(options: readonly Option[], matches: (option: Option) => boolean) {
  return options.reduce<Option | undefined>((latest, option) => {
    if (matches(option) && (!latest || Date.parse(option.created_at) >= Date.parse(latest.created_at))) return option;
    return latest;
  }, undefined);
}

type StoreDefaults = Pick<Option, 'address' | 'map_url' | 'hours_note' | 'tax_rate' | 'shipping_amount' | 'shipping_currency'> & {
  channel: Option['channel'] | null;
  currency?: Option['currency'];
};

export function prefillStore<T extends StoreDefaults>(draft: T, name: string, options: readonly Option[]): Omit<T, keyof StoreDefaults> & Omit<StoreDefaults, 'currency'> & Pick<T, 'currency'> {
  const key = storeKey(name);
  if (!key) return draft;
  const previous = latestStoreOption(options, option => storeKey(option.store) === key);
  if (!previous) return draft;
  // A shipping amount only carries over between prices in the same currency.
  const sameCurrency = !draft.currency || draft.currency === previous.currency;
  return {
    ...draft,
    address: draft.address?.trim() ? draft.address : previous.address,
    map_url: draft.map_url?.trim() ? draft.map_url : previous.map_url,
    hours_note: draft.hours_note?.trim() ? draft.hours_note : previous.hours_note,
    channel: draft.channel ?? previous.channel,
    tax_rate: draft.tax_rate ?? previous.tax_rate,
    shipping_amount: draft.shipping_amount ?? (sameCurrency ? previous.shipping_amount : null),
    shipping_currency: draft.shipping_currency ?? (sameCurrency ? previous.shipping_currency : null),
  };
}

export function formatStoreShipping(amount: number, currency: Currency | null) {
  return `${currency === 'CNY' ? '¥' : '$'}${amount.toFixed(2)}`;
}

export function relativeTime(timestamp: string, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(timestamp)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
