import { expect, it } from 'vitest';
import { detectStore, extractShare, latestStoreOption, prefillStore, relativeTime, safeUrl, storeNames, storeTitle } from './stores';
import type { Option } from './types';
it('detects CNY retailers', () => {
  for (const [url, store] of [
    ['https://item.taobao.com/a', 'Taobao'], ['https://m.tb.cn/a', 'Taobao'], ['https://e.tb.cn/a', 'Taobao'],
    ['https://detail.tmall.com/a', 'Tmall'], ['https://item.jd.com/a', 'JD'],
  ]) expect(detectStore(url), url).toEqual({ store, currency: 'CNY' });
});
it('detects USD retailers', () => {
  for (const [url, store] of [
    ...['amazon.com', 'a.co', 'amzn.to'].map(d => [`https://${d}/a`, 'Amazon']),
    ...Object.entries({ 'bestbuy.com': 'Best Buy', 'target.com': 'Target', 'walmart.com': 'Walmart', 'costco.com': 'Costco', 'nordstrom.com': 'Nordstrom', 'sephora.com': 'Sephora', 'ulta.com': 'Ulta', 'uniqlo.com': 'Uniqlo', 'zara.com': 'Zara', 'apple.com': 'Apple' }).map(([d, s]) => [`https://www.${d}/a`, s]),
  ]) expect(detectStore(url), url).toEqual({ store, currency: 'USD' });
});
it('uses the hostname and USD for unknown and imitation domains', () => {
  expect(detectStore('https://www.example.com/a')).toEqual({ store: 'example.com', currency: 'USD' });
  expect(detectStore('https://taobao.com.evil.com')).toEqual({ store: 'taobao.com.evil.com', currency: 'USD' });
});
it('extracts the first URL from Taobao share text and uses the quoted product name', () => {
  expect(extractShare('\u3010\u6dd8\u5b9d\u3011\u9650\u65f6\u6ee1300\u51cf50 \u5c0f\u718a\u7761\u8863 https://m.tb.cn/h.Tabc123?tk=AbCd CZ001 \u300c\u5c0f\u718a\u7eaf\u68c9\u7761\u8863\u300d \u70b9\u51fb\u94fe\u63a5\u76f4\u63a5\u6253\u5f00 https://example.com')).toEqual({ url: 'https://m.tb.cn/h.Tabc123?tk=AbCd', name: '\u5c0f\u718a\u7eaf\u68c9\u7761\u8863' });
});
it('handles the real Taobao share format: label before the link, product name after it', () => {
  expect(extractShare('\u3010\u6dd8\u5b9d\u3011https://e.tb.cn/h.abc123?tk=XyZ CZ0001 \u300cNike \u7537\u58eb\u8fd0\u52a8\u978b Air Max\u300d\n\u70b9\u51fb\u94fe\u63a5\u76f4\u63a5\u6253\u5f00 \u6216\u8005 \u6dd8\u5b9d\u641c\u7d22\u76f4\u63a5\u6253\u5f00')).toEqual({ url: 'https://e.tb.cn/h.abc123?tk=XyZ', name: 'Nike \u7537\u58eb\u8fd0\u52a8\u978b Air Max' });
});
it('does not use a bare platform label as the name', () => { expect(extractShare('\u3010\u5929\u732b\u3011https://m.tb.cn/h.xyz').name).toBe(''); });
it('handles punctuation, whitespace, and text without a link', () => { expect(extractShare('  \u3010\u5546\u54c1\u3011  \u597d\u7269\n https://a.co/test\u3002')).toEqual({ name: '\u5546\u54c1 \u597d\u7269', url: 'https://a.co/test' }); expect(extractShare('no link').url).toBe(''); });
it.each(['javascript:alert(1)', 'ftp://example.com/file', 'https://', 'https:///item', 'bad input', 'example..com/x'])('rejects invalid link %s', value => {
  expect(safeUrl(value)).toBeUndefined();
  expect(extractShare(value).url).toBe('');
});
it.each([
  ['HTTPS://WWW.Example.COM/Item?Token=AbC%2f#Part', 'https://www.example.com/Item?Token=AbC%2f#Part'],
  ['Example.COM/x?Key=Value', 'https://example.com/x?Key=Value'],
  ['http://Example.COM:8080/Item', 'http://example.com:8080/Item'],
])('normalizes %s while preserving case outside the host and scheme', (input, expected) => {
  expect(safeUrl(input)).toBe(expected);
  expect(extractShare(input).url).toBe(expected);
});

it('uses the saved store name, then the bare hostname, then the default title', () => {
  const url = 'https://www.amazon.com:443/item?id=1';
  expect(storeTitle({ store: ' Amazon ', url })).toBe('Amazon');
  expect(storeTitle({ store: ' ', url })).toBe('amazon.com');
  expect(storeTitle({ store: null, url: null })).toBe('Store');
  expect(storeTitle({ store: null, url: 'javascript:alert(1)' })).toBe('Store');
});

const old: Option = {
  id: 'old', item_id: 'item', store: 'Target', created_at: '2026-11-01T10:00:00Z', price_checked_at: '2026-11-25T00:00:00Z',
  price: 12, variant: 'Blue', url: null, currency: 'USD', channel: 'online', address: 'Old address',
  map_url: 'https://example.com/old', hours_note: '9–4', tax_rate: 9, shipping_amount: 5, shipping_currency: 'USD',
};
const recent: Option = {
  ...old, id: 'recent', store: ' target ', created_at: '2026-11-21T10:00:00Z', channel: 'in_person', address: 'New address',
  map_url: 'https://example.com/new', hours_note: '9–5', tax_rate: 11, shipping_amount: 6, shipping_currency: 'CNY',
};
const other = { ...recent, id: 'other', store: 'Uniqlo', created_at: '2026-11-22T10:00:00Z', tax_rate: null };
const history = [recent, other, old];
const empty = { channel: null, address: null, map_url: null, hours_note: null, tax_rate: null, shipping_amount: null, shipping_currency: null };

it('suggests distinct named stores and prefills from the newest matching option by creation time', () => {
  expect(storeNames([old, recent, other, { ...other, store: null }])).toEqual(['Target', 'Uniqlo']);
  expect(prefillStore(empty, ' TARGET ', history)).toEqual({
    channel: 'in_person', address: 'New address', map_url: 'https://example.com/new', hours_note: '9–5',
    tax_rate: 11, shipping_amount: 6, shipping_currency: 'CNY',
  });
  expect(prefillStore(empty, 'Tar', history)).toBe(empty);
  expect(latestStoreOption(history, option => option.tax_rate != null)).toBe(recent);
  expect(latestStoreOption(history, option => option.shipping_amount != null)).toBe(other);
});

it('fills only empty store fields and preserves explicit zeroes and selections', () => {
  const draft = { ...empty, channel: 'online' as const, address: 'My address', hours_note: ' ', tax_rate: 0, shipping_amount: 0, shipping_currency: 'USD' as const };
  expect(prefillStore(draft, 'Target', history)).toEqual({
    ...draft, map_url: 'https://example.com/new', hours_note: '9–5',
  });
  expect(prefillStore(empty, 'Target', [{ ...recent, address: null }, old]).address).toBeNull();
});

it('does not prefill shipping from a price in another currency', () => {
  const filled = prefillStore({ ...empty, currency: 'CNY' as const }, 'Target', history);
  expect(filled).toMatchObject({ tax_rate: 11, shipping_amount: null, shipping_currency: null });
});

it.each([
  [0, 'just now'], [59, 'just now'], [60, '1 min ago'], [300, '5 min ago'], [3599, '59 min ago'], [3600, '1 hour ago'],
  [7200, '2 hours ago'], [86399, '23 hours ago'], [86400, '1 day ago'], [259200, '3 days ago'], [-60, 'just now'],
] as const)('formats a price checked %d seconds ago as %s', (seconds, expected) => {
  const timestamp = '2026-11-22T02:31:50Z';
  expect(relativeTime(timestamp, Date.parse(timestamp) + seconds * 1000)).toBe(expected);
});
