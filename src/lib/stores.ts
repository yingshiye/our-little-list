import type { Currency } from './types';
const stores: [string[], string, Currency][] = [
  [['taobao.com', 'm.tb.cn', 'e.tb.cn'], 'Taobao', 'CNY'], [['tmall.com'], 'Tmall', 'CNY'], [['jd.com'], 'JD', 'CNY'],
  [['amazon.com', 'a.co', 'amzn.to'], 'Amazon', 'USD'],
  ...Object.entries({ 'bestbuy.com': 'Best Buy', 'target.com': 'Target', 'walmart.com': 'Walmart', 'costco.com': 'Costco', 'nordstrom.com': 'Nordstrom', 'sephora.com': 'Sephora', 'ulta.com': 'Ulta', 'uniqlo.com': 'Uniqlo', 'zara.com': 'Zara', 'apple.com': 'Apple' }).map(([domain, name]): [string[], string, Currency] => [[domain], name, 'USD']),
];
export function extractShare(text: string) {
  const match = /https?:\/\/[^\s<>"'【】]+/i.exec(text);
  // Real Taobao/Tmall shares put the product name in 「…」 AFTER the link; prefer it. Otherwise use the text before the link, minus a bare platform label.
  const quoted = /[「『]([^」』]+)[」』]/.exec(text)?.[1]?.replace(/\s+/g, ' ').trim();
  const before = match ? text.slice(0, match.index).replace(/【(淘宝|天猫|京东|拼多多)】/g, ' ').replace(/[【】]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return { url: match ? match[0].replace(/[，。；！、）)\],;!?]+$/u, '') : '', name: match ? (quoted || before) : '' };
}
export function safeUrl(value: string | null): string | undefined {
  try { const url = new URL(value ?? ''); return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined; } catch { return undefined; }
}
export function detectStore(value: string): { store: string; currency: Currency } {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    const found = stores.find(([domains]) => domains.some(domain => host === domain || host.endsWith(`.${domain}`)));
    return { store: found?.[1] ?? host, currency: found?.[2] ?? 'USD' };
  } catch { return { store: '', currency: 'USD' }; }
}
