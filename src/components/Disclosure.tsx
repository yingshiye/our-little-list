import { useEffect, useRef, useState, type ReactNode } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import { enter } from '../motion';

export function Disclosure({ initialOpen = false, className = '', instant = false, onExpandedChange, summary, children }: {
  initialOpen?: boolean;
  className?: string;
  instant?: boolean;
  onExpandedChange?: (expanded: boolean, trigger: HTMLElement) => void;
  summary: (expanded: boolean) => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [expanded, setExpanded] = useState(initialOpen);
  const content = useRef<HTMLDivElement>(null);
  const animation = useRef<ReturnType<typeof animate> | null>(null);
  const reduced = useReducedMotion();
  useEffect(() => () => animation.current?.stop(), []);

  return <details className={`disclosure ${className}`} open={open}>
    <summary aria-expanded={expanded} onClick={event => {
      event.preventDefault();
      const details = event.currentTarget.parentElement as HTMLDetailsElement;
      const panel = content.current;
      if (!panel) return;
      animation.current?.stop();
      const opening = !expanded;
      setExpanded(opening);
      if (instant) {
        details.open = opening;
        setOpen(opening);
        onExpandedChange?.(opening, event.currentTarget);
        return;
      }
      setOpen(true);
      details.open = true;
      panel.inert = !opening;
      const frames = opening ? [0, 1] : [1, 0];
      const current = animate(panel, reduced ? { opacity: frames } : { opacity: frames, scaleY: frames }, enter);
      animation.current = current;
      onExpandedChange?.(opening, event.currentTarget);
      void current.then(() => {
        if (animation.current === current) setOpen(opening);
      });
    }}>{summary(expanded)}</summary>
    <div ref={content} style={{ transformOrigin: 'top' }}>{children}</div>
  </details>;
}
