import { useEffect, useState, type RefObject } from 'react';

// Keep these in sync with the breakpoints in style.css.
export const twoPageQuery = '(min-width: 60rem) and (min-height: 37.5rem)';

export function useMediaQuery(query: string) {
  const read = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches);
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    const list = typeof window === 'undefined' ? undefined : window.matchMedia?.(query);
    if (!list?.addEventListener) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** Publishes how far the iOS keyboard covers the page, so bottom bars and sheets can sit above it. */
export function useKeyboardInset(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    const view = element?.ownerDocument?.defaultView;
    const viewport = view?.visualViewport;
    if (!element || !view || !viewport) return;
    const follow = () => {
      const offset = viewport.scale === 1 ? view.innerHeight - viewport.height - viewport.offsetTop : 0;
      element.style.setProperty('--sheet-keyboard', `${Math.max(0, offset)}px`);
      // iOS can also shift the page up under the keyboard; centered sheets must start below that.
      element.style.setProperty('--sheet-top', `${viewport.scale === 1 ? Math.max(0, viewport.offsetTop) : 0}px`);
      element.style.setProperty('--sheet-viewport-height', `${viewport.height}px`);
    };
    follow();
    viewport.addEventListener('resize', follow);
    viewport.addEventListener('scroll', follow);
    return () => {
      viewport.removeEventListener('resize', follow);
      viewport.removeEventListener('scroll', follow);
    };
  }, [ref]);
}
