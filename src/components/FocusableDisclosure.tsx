import { useImperativeHandle, useRef, type ComponentProps, type Ref } from 'react';
import { Disclosure } from './Disclosure';

export type DisclosureHandle = { reveal: (target?: HTMLElement) => void };

export function FocusableDisclosure({ focusOnOpen, onExpandedChange, ref, ...props }: ComponentProps<typeof Disclosure> & {
  focusOnOpen?: string;
  onExpandedChange?: (expanded: boolean) => void;
  ref?: Ref<DisclosureHandle>;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const summary = () => wrapper.current?.querySelector<HTMLElement>('details > summary');
  function focusFirstField() {
    if (focusOnOpen) wrapper.current?.querySelector<HTMLElement>(focusOnOpen)?.focus();
  }

  useImperativeHandle(ref, () => ({ reveal(target) {
    const trigger = summary();
    if (trigger?.getAttribute('aria-expanded') === 'false') {
      trigger.click();
      if (!target) return;
    }
    if (target) target.focus({ preventScroll: true });
    else focusFirstField();
  } }));

  return <div ref={wrapper} onClick={event => {
    const trigger = summary();
    if (!trigger?.contains(event.target as Node)) return;
    // Disclosure has updated the native panel, while aria-expanded still reflects the previous render.
    const opening = trigger.getAttribute('aria-expanded') === 'false';
    if (opening) focusFirstField();
    else trigger.focus();
    onExpandedChange?.(opening);
  }}><Disclosure {...props} /></div>;
}
