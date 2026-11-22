import { expect, it } from 'vitest';
import { detectStore, extractShare, safeUrl } from './stores';
it.each([
  ['https://item.taobao.com/a', 'Taobao', 'CNY'], ['https://m.tb.cn/a', 'Taobao', 'CNY'], ['https://e.tb.cn/a', 'Taobao', 'CNY'], ['https://detail.tmall.com/a', 'Tmall', 'CNY'], ['https://item.jd.com/a', 'JD', 'CNY'],
  ...['amazon.com', 'a.co', 'amzn.to'].map(d => [`https://${d}/a`, 'Amazon', 'USD']),
  ...Object.entries({ 'bestbuy.com': 'Best Buy', 'target.com': 'Target', 'walmart.com': 'Walmart', 'costco.com': 'Costco', 'nordstrom.com': 'Nordstrom', 'sephora.com': 'Sephora', 'ulta.com': 'Ulta', 'uniqlo.com': 'Uniqlo', 'zara.com': 'Zara', 'apple.com': 'Apple' }).map(([d, s]) => [`https://www.${d}/a`, s, 'USD']),
  ['https://www.example.com/a', 'example.com', 'USD'], ['https://taobao.com.evil.com', 'taobao.com.evil.com', 'USD'],
])('detects %s', (url, store, currency) => expect(detectStore(url)).toEqual({ store, currency }));
it('extracts the first URL from Taobao share text and uses the quoted product name', () => {
  expect(extractShare('【淘宝】限时满300减50 小熊睡衣 https://m.tb.cn/h.Tabc123?tk=AbCd CZ001 「小熊纯棉睡衣」 点击链接直接打开 https://example.com')).toEqual({ url: 'https://m.tb.cn/h.Tabc123?tk=AbCd', name: '小熊纯棉睡衣' });
});
it('handles the real Taobao share format: label before the link, product name after it', () => {
  expect(extractShare('【淘宝】https://e.tb.cn/h.abc123?tk=XyZ CZ0001 「Nike 男士运动鞋 Air Max」\n点击链接直接打开 或者 淘宝搜索直接打开')).toEqual({ url: 'https://e.tb.cn/h.abc123?tk=XyZ', name: 'Nike 男士运动鞋 Air Max' });
});
it('does not use a bare platform label as the name', () => { expect(extractShare('【天猫】https://m.tb.cn/h.xyz').name).toBe(''); });
it('handles punctuation, whitespace, and text without a link', () => { expect(extractShare('  【商品】  好物\n https://a.co/test。')).toEqual({ name: '商品 好物', url: 'https://a.co/test' }); expect(extractShare('no link').url).toBe(''); });
it('rejects executable links', () => { expect(safeUrl('javascript:alert(1)')).toBeUndefined(); });
