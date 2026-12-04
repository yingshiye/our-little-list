export const tripViews = { plan: 'Plan', todos: 'To-do', packing: 'Packing' };
export type TripView = keyof typeof tripViews;

const key = (tripId: string) => `couple-lab:trip-view:${tripId}`;

/** A trip reopens on the tab it was left on; a new one starts on the plan. */
export function readTripView(tripId: string): TripView {
  try {
    const saved = localStorage.getItem(key(tripId));
    if (saved === 'todos' || saved === 'packing') return saved;
  } catch { /* Storage may be unavailable. */ }
  return 'plan';
}

export function rememberTripView(tripId: string, view: TripView) {
  try { localStorage.setItem(key(tripId), view); } catch { /* Keep the choice for this visit only. */ }
}
