import { useEffect, useRef, useState } from 'react';
import { feedbackLifetime, duration } from '../motion';

export function Icon({ kind }: { kind: 'check' | 'add' | 'store' | 'talk' | 'flag' | 'edit' | 'trash' }) {
  const paths = {
    check: 'm4 10 4 4 8-9', add: 'M10 3v14M3 10h14',
    store: 'M3 8l2-5h10l2 5ZM4 8v9h12V8M8 17v-6h4v6',
    talk: 'M3 3h14v10H9l-5 4v-4H3Z', flag: 'M4 18V3h12l-3 4 3 4H4',
    trash: 'M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M8.5 8v6M11.5 8v6',
    edit: 'm3 17 1-5L14 2l4 4L8 16Zm9-13 4 4',
  };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d={paths[kind]} /></svg>;
}

export function useFeedback() {
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null);
  const sequence = useRef(0);
  useEffect(() => {
    const clear = () => setNotice(null);
    if (typeof window === 'undefined') return;
    window.addEventListener('clear-write-feedback', clear);
    return () => window.removeEventListener('clear-write-feedback', clear);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.text === 'Saved' ? feedbackLifetime : feedbackLifetime + duration.base * 1000);
    return () => clearTimeout(timer);
  }, [notice]);
  function clear() {
    if (typeof window !== 'undefined') window.dispatchEvent?.(new Event('clear-write-feedback'));
    setNotice(null);
  }
  function show(text = 'Saved') {
    clear();
    setNotice({ text, id: ++sequence.current });
  }
  const feedback = <span role="status" aria-live="polite" aria-atomic="true">{notice && <span key={notice.id} className={notice.text === 'Saved' ? 'save-notice saved' : 'save-notice'}>{notice.text === 'Saved' && <Icon kind="check" />}{notice.text}</span>}</span>;
  return { show, clear, feedback };
}

export function FocusError({ message }: { message: string }) {
  const error = useRef<HTMLParagraphElement>(null);
  useEffect(() => { error.current?.focus(); }, [message]);
  return <p role="alert" tabIndex={-1} ref={error}>{message}</p>;
}
