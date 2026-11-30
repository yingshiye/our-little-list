import { formatUSD, storeShipping } from '../lib/money';
import type { List, Option } from '../lib/types';

export function ItemPrice({ option, quantity, priceUsd, list }: { option: Option; quantity: number; priceUsd: number; list: List }) {
  const usd = formatUSD(priceUsd);
  const yuan = option.currency === 'CNY' ? `¥${option.price.toFixed(2)}${quantity > 1 ? ` × ${quantity}` : ''} ≈ ` : '';
  const tax = option.currency === 'USD' && (option.tax_rate ?? list.default_tax_rate) > 0;
  const shipping = (storeShipping(option) ?? 0) > 0;
  const includes = [tax && 'tax', shipping && 'shipping'].filter(Boolean).join(' & ');
  return <>{yuan + usd}{includes && <small> incl. {includes}</small>}</>;
}
