import { useEffect, useState } from 'react';
import { duration, feedbackLifetime } from '../motion';
import { Icon } from './Feedback';

export function useDeletionNotice() {
  const [notice, setNotice] = useState<{ name: string } | null>(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const clear = () => setNotice(null);
    window.addEventListener('clear-write-feedback', clear);
    return () => window.removeEventListener('clear-write-feedback', clear);
  }, []);
  useEffect(() => {
    if (!notice || focused) return;
    const timer = setTimeout(() => setNotice(null), feedbackLifetime + duration.base * 1000);
    return () => clearTimeout(timer);
  }, [notice, focused]);

  function show(name: string) {
    if (typeof window !== 'undefined') window.dispatchEvent?.(new Event('clear-write-feedback'));
    setFocused(false);
    setNotice({ name });
  }

  const feedback = <span className={notice ? 'save-notice deletion-notice' : undefined}>
    <span role="status" aria-live="polite" aria-atomic="true">{notice && <span className="deletion-message"><Icon kind="flag" />Deleted "{notice.name}"</span>}</span>
    {notice && <button type="button" aria-label="Dismiss deletion notice" onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)} onClick={() => setNotice(null)}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m5 5 10 10m0-10L5 15" /></svg>
    </button>}
  </span>;
  return { show, feedback };
}
