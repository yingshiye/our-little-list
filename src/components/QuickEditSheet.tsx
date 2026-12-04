import { useEffect, useId, useLayoutEffect, useRef, type FormEvent, type ReactNode, type RefObject } from 'react';
import { motion } from 'motion/react';
import { enter, liftIn, settled } from '../motion';
import { FocusError } from './Feedback';
import { WritingControl } from './MotionFeedback';

export function QuickEditSheet({ title, trigger, initialFocus = 'input, select, textarea', busy, error, feedback, onClose, onSubmit, children }: {
  title: string;
  trigger: HTMLButtonElement | RefObject<HTMLButtonElement | null>;
  initialFocus?: string;
  busy: boolean;
  error: string;
  feedback?: ReactNode;
  onClose: () => void;
  onSubmit: (form: HTMLFormElement) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const button = 'current' in trigger ? trigger.current : trigger;
    // iOS scrolls the page behind the sheet to reveal the focused field; put it back on close.
    const view = dialog.ownerDocument?.defaultView;
    const [x, y] = view ? [view.scrollX, view.scrollY] : [0, 0];
    dialog.showModal();
    const field = dialog.querySelector<HTMLElement>(initialFocus);
    field?.focus({ preventScroll: true });
    // Longer text is usually added to, so start after what is already there.
    if (field && field.tagName === 'TEXTAREA') {
      const area = field as HTMLTextAreaElement;
      area.setSelectionRange(area.value.length, area.value.length);
    }
    return () => {
      dialog.close();
      if (view) {
        view.scrollTo(x, y);
        view.requestAnimationFrame(() => view.scrollTo(x, y));
      }
      // Let the closing render re-enable the trigger before restoring focus.
      queueMicrotask(() => {
        if (!dialog.open) button?.focus({ preventScroll: true });
      });
    };
  }, [trigger, initialFocus]);

  // Lift the bottom sheet above the iOS keyboard so the field stays visible without scrolling.
  useEffect(() => {
    const dialog = ref.current;
    const view = dialog?.ownerDocument?.defaultView;
    const viewport = view?.visualViewport;
    if (!dialog || !view || !viewport) return;
    const follow = () => {
      const offset = viewport.scale === 1 ? view.innerHeight - viewport.height - viewport.offsetTop : 0;
      dialog.style.setProperty('--sheet-keyboard', `${Math.max(0, offset)}px`);
      dialog.style.setProperty('--sheet-viewport-height', `${viewport.height}px`);
    };
    follow();
    viewport.addEventListener('resize', follow);
    viewport.addEventListener('scroll', follow);
    return () => {
      viewport.removeEventListener('resize', follow);
      viewport.removeEventListener('scroll', follow);
    };
  }, []);

  function dismiss() {
    if (!busy) onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy) onSubmit(event.currentTarget);
  }

  return <dialog ref={ref} className="quick-edit-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <motion.div className="quick-edit-sheet-panel" initial={liftIn} animate={settled} transition={enter}>
      <h2 id={titleId}>{title}</h2>
      <form onSubmit={submit}>
        <fieldset className="quick-edit-fields" disabled={busy}>{children}</fieldset>
        <div className="actions">
          <WritingControl busy={busy}><button type="submit" className="primary" disabled={busy}>Save</button></WritingControl>
          <button type="button" disabled={busy} onClick={dismiss}>Cancel</button>
        </div>
        {feedback}
        {error && <FocusError message={error} />}
      </form>
    </motion.div>
  </dialog>;
}
