import type { ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { flip, numberIn, numberOut, settled } from '../motion';

export function RollingCount({ count, id, symbol }: { count: number; id?: string; symbol?: string }) {
  const present = useIsPresent();
  return <motion.span id={id} className="reaction-count" aria-hidden={!present || undefined}
    initial={symbol ? numberIn : false} animate={settled} exit={symbol ? numberOut : undefined} transition={flip}>
    <span className="visually-hidden">{symbol ? `${symbol} ${count}` : count}</span>
    {symbol && <span aria-hidden="true">{symbol}</span>}
    <span className="reaction-digits" aria-hidden="true">
      <AnimatePresence initial={false}>
        <motion.span key={count} initial={numberIn} animate={settled} exit={numberOut} transition={flip}>{count}</motion.span>
      </AnimatePresence>
    </span>
  </motion.span>;
}

export function WritingControl({ busy, children }: { busy: boolean; children: ReactNode }) {
  return <span className="writing-control">{children}
    {busy && <span className="writing-dots" aria-hidden="true"><i /><i /><i /></span>}
  </span>;
}
