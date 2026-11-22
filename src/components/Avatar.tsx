import type { Animal } from '../lib/types';
export const animals: Animal[] = ['bunny', 'cat', 'dog', 'bear'];
export const defaultColors: Record<Animal, string> = { bunny: '#E9A6AF', cat: '#D9AE72', dog: '#99B7D2', bear: '#B8A1CB' };
export const colors = ['#E9A6AF', '#D9AE72', '#99B7D2', '#B8A1CB', '#9DBBA5', '#E6C66D', '#C79F88', '#A7BFC1'];
export function Avatar({ animal, color, size = 48 }: { animal: Animal; color: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`${animal} avatar`}>
    <g fill={color} stroke="#493E38" strokeWidth="2.5" strokeLinejoin="round">
      {animal === 'bunny' && <><ellipse cx="35" cy="27" rx="10" ry="24" /><ellipse cx="65" cy="27" rx="10" ry="24" /></>}
      {animal === 'cat' && <><path d="M19 52 L18 14 L45 35 Z" /><path d="M55 35 L82 14 L81 52 Z" /></>}
      {animal === 'bear' && <><circle cx="24" cy="31" r="16" /><circle cx="76" cy="31" r="16" /></>}
      <ellipse cx="50" cy="60" rx="35" ry="32" />
      {animal === 'dog' && <><ellipse cx="18" cy="54" rx="12" ry="27" transform="rotate(12 18 54)" /><ellipse cx="82" cy="54" rx="12" ry="27" transform="rotate(-12 82 54)" /></>}
    </g>
    <g fill="#493E38"><circle cx="38" cy="57" r="3" /><circle cx="62" cy="57" r="3" /><ellipse cx="50" cy="67" rx="4" ry="3" /></g>
    <path d="M43 74 Q50 80 57 74" fill="none" stroke="#493E38" strokeWidth="2" strokeLinecap="round" />
  </svg>;
}
