import { Component, useEffect, useState, type ReactNode } from 'react';
import { FocusError } from './Feedback';

export const slowLoadDelay = 10_000;

export function useSlowLoad(loading: boolean, attempt: string | number = 0) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), slowLoadDelay);
    return () => clearTimeout(timer);
  }, [loading, attempt]);
  return loading && slow;
}

export class LazyPageError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <>
      <FocusError message="Could not open wish details." />
      <button onClick={() => window.location.reload()}>Try again</button>
    </>;
  }
}
