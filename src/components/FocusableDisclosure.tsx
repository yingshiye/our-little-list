import { useImperativeHandle, useRef, type ComponentProps, type Ref } from 'react';
import { Disclosure } from './Disclosure';

export type DisclosureHandle = { reveal: (target?: HTMLElement) => void };

export function FocusableDisclosure({ focusOnOpen, onExpandedChange, ref, ...props }: Omit<ComponentProps<typeof Disclosure>, 'onExpandedChange'> & {
  focusOnOpen?: string;
  onExpandedChange?: (expanded: boolean) => void;
  ref?: Ref<DisclosureHandle>;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const summary = () => wrapper.current?.querySelector<HTMLElement>('details > summary');
  function focusFirstField() {
    if (!focusOnOpen) return;
    wrapper.current?.querySelector<HTMLElement>(focusOnOpen)?.focus();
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

  return <div ref={wrapper}><Disclosure {...props} instant={Boolean(focusOnOpen)} onExpandedChange={(opening, trigger) => {
    if (opening) focusFirstField();
    else trigger.focus({ preventScroll: true });
    onExpandedChange?.(opening);
  }} /></div>;
}
