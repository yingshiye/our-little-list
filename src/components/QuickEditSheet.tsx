import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { enter, liftIn, settled } from '../motion';
import { FocusError } from './Feedback';
import { WritingControl } from './MotionFeedback';

export function QuickEditSheet({ title, trigger, busy, error, feedback, onClose, onSubmit, children }: {
  title: string;
  trigger: HTMLButtonElement;
  busy: boolean;
  error: string;
  feedback: ReactNode;
  onClose: () => void;
  onSubmit: (form: HTMLFormElement) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      // Let the closing render re-enable the trigger before restoring focus.
      queueMicrotask(() => {
        if (!dialog.open) trigger.focus({ preventScroll: true });
      });
    };
  }, [trigger]);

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
