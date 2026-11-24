import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const positions = new Map<string, number>();

export function RouteScroll() {
  const { key, state, hash } = useLocation();
  const navigation = useNavigationType();
  useLayoutEffect(() => {
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const savedKey = navigation === 'POP' && positions.has(key) ? key : state?.restoreKey;
    window.scrollTo(0, savedKey ? positions.get(savedKey) ?? 0 : 0);
    if (!savedKey && hash === '#price') {
      const field = document.querySelector<HTMLElement>('.option-form [name="store-price"]') ?? document.getElementById('where-to-buy');
      field?.scrollIntoView({ block: 'center' });
      field?.focus({ preventScroll: true });
    }
    const remember = () => positions.set(key, window.scrollY);
    window.addEventListener('scroll', remember, { passive: true });
    // Capture link navigation even when a scroll event is still pending.
    document.addEventListener('click', remember, true);
    return () => {
      window.removeEventListener('scroll', remember);
      document.removeEventListener('click', remember, true);
      history.scrollRestoration = previous;
    };
  }, [key, hash, navigation, state]);
  return null;
}
