const motifs = [
  'M8 8h.1M18 8h.1M28 8h.1M8 18h.1M18 18h.1M28 18h.1M8 28h.1M18 28h.1M28 28h.1',
  'M3 12q5-6 10 0t10 0t10 0M3 24q5-6 10 0t10 0t10 0',
  'M5 5h26v26H5zM14 5v26M22 5v26M5 14h26M5 22h26',
  'm18 3 4 10 11 1-8 7 2 11-9-6-9 6 2-11-8-7 11-1z',
  'M7 28C4 13 16 8 30 5c0 16-8 26-23 23Zm-3 5 17-18',
  'M10 27a7 7 0 1 1 1-14 8 8 0 0 1 15 2 6 6 0 1 1 2 12Z',
];

export function WishInitial({ id, name }: { id: string; name: string }) {
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const variant = (hash >>> 0) % motifs.length;

  return <div className="wish-initial" data-variant={variant} aria-hidden="true">
    {Array.from(name.trim())[0]}
    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={motifs[variant]} />
    </svg>
  </div>;
}
