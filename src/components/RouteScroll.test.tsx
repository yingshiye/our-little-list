import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RouteScroll } from './RouteScroll';

const route = vi.hoisted(() => ({
  location: { key: '', hash: '', state: null as { restoreKey: string } | null },
  navigation: 'PUSH',
  effect: undefined as (() => () => void) | undefined,
}));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useLayoutEffect: (effect: () => () => void) => { route.effect = effect; },
}));
vi.mock('react-router-dom', () => ({
  useLocation: () => route.location,
  useNavigationType: () => route.navigation,
}));

let page: EventTarget & { scrollTo: ReturnType<typeof vi.fn>; scrollY: number };
let doc: EventTarget & { querySelector: ReturnType<typeof vi.fn>; getElementById: ReturnType<typeof vi.fn> };
let browserHistory: Pick<History, 'scrollRestoration'>;
let cleanup: (() => void) | undefined;

beforeEach(() => {
  page = Object.assign(new EventTarget(), { scrollTo: vi.fn(), scrollY: 0 });
  doc = Object.assign(new EventTarget(), { querySelector: vi.fn(), getElementById: vi.fn() });
  browserHistory = { scrollRestoration: 'auto' };
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('history', browserHistory);
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

function navigate(key: string, navigation = 'PUSH', hash = '', restoreKey?: string) {
  cleanup?.();
  route.location = { key, hash, state: restoreKey ? { restoreKey } : null };
  route.navigation = navigation;
  expect(RouteScroll()).toBeNull();
  cleanup = route.effect!();
}

it('restores scroll by navigation key or explicit back-link state and removes listeners on cleanup', () => {
  const unlistenScroll = vi.spyOn(page, 'removeEventListener');
  const unlistenClick = vi.spyOn(doc, 'removeEventListener');
  navigate('list');
  expect(browserHistory.scrollRestoration).toBe('manual');
  expect(page.scrollTo).toHaveBeenLastCalledWith(0, 0);
  page.scrollY = 180;
  page.dispatchEvent(new Event('scroll'));
  navigate('first-detail');
  expect(page.scrollTo).toHaveBeenLastCalledWith(0, 0);
  navigate('list', 'POP', '', 'missing');
  expect(page.scrollTo).toHaveBeenLastCalledWith(0, 180);

  page.scrollY = 260;
  doc.dispatchEvent(new Event('click'));
  navigate('second-detail');
  navigate('back-link', 'PUSH', '', 'list');
  expect(page.scrollTo).toHaveBeenLastCalledWith(0, 260);
  expect(unlistenScroll).toHaveBeenCalledWith('scroll', expect.any(Function));
  expect(unlistenClick).toHaveBeenCalledWith('click', expect.any(Function), true);
  cleanup?.();
  cleanup = undefined;
  expect(browserHistory.scrollRestoration).toBe('auto');
});

it('scrolls and focuses the price input, or the store section when the input is absent', () => {
  const field = { scrollIntoView: vi.fn(), focus: vi.fn() };
  const section = { scrollIntoView: vi.fn(), focus: vi.fn() };
  doc.querySelector.mockReturnValueOnce(field);
  doc.getElementById.mockReturnValueOnce(section);
  navigate('price-input', 'PUSH', '#price');
  expect(doc.querySelector).toHaveBeenCalledExactlyOnceWith('.option-form [name="store-price"]');
  expect(doc.getElementById).not.toHaveBeenCalled();
  expect(field.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center' });
  expect(field.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });

  navigate('price-section', 'PUSH', '#price');
  expect(doc.getElementById).toHaveBeenCalledExactlyOnceWith('where-to-buy');
  expect(section.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center' });
  expect(section.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });

  navigate('missing-price-target', 'PUSH', '#price');
  expect(page.scrollTo).toHaveBeenLastCalledWith(0, 0);
});
