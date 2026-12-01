import { useEffect, useState } from 'react';

export function useOfflineShellReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const worker = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;
    let controller: ServiceWorker | null = null;
    let active = true;
    const check = () => setReady(Boolean(registration?.active && controller === registration.active && controller.state === 'activated'));
    function trackController() {
      controller?.removeEventListener('statechange', check);
      controller = worker.controller;
      controller?.addEventListener('statechange', check);
      check();
    }
    worker.addEventListener('controllerchange', trackController);
    void worker.ready.then(value => {
      if (!active) return;
      registration = value;
      trackController();
    }).catch(() => {});
    return () => {
      active = false;
      controller?.removeEventListener('statechange', check);
      worker.removeEventListener('controllerchange', trackController);
    };
  }, []);
  return ready;
}

export function registerOfflineShell() {
  if (!navigator.serviceWorker) return;
  const worker = navigator.serviceWorker;
  let controller = worker.controller;
  let updatePending = false;
  const editedForms = new Set<HTMLFormElement>();
  function rememberEdit(event: Event) {
    if (event.target instanceof Element) {
      const form = event.target.closest('form');
      if (form) editedForms.add(form);
    }
  }
  document.addEventListener('input', rememberEdit, true);
  document.addEventListener('change', rememberEdit, true);

  function reloadWhenSafe() {
    for (const form of editedForms) if (!form.isConnected) editedForms.delete(form);
    if (updatePending && document.visibilityState === 'visible' && !editedForms.size && !document.querySelector('dialog[open]')) {
      updatePending = false;
      window.location.reload();
    }
  }
  worker.addEventListener('controllerchange', () => {
    // First install claims the page without replacing its code.
    if (controller && worker.controller && worker.controller !== controller) updatePending = true;
    controller = worker.controller;
    reloadWhenSafe();
  });
  void worker.register('/sw.js', { updateViaCache: 'none' }).then(registration => {
    const checkForUpdate = () => {
      if (document.visibilityState !== 'visible') return;
      reloadWhenSafe();
      void registration.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', checkForUpdate);
    window.addEventListener('pageshow', checkForUpdate);
    window.addEventListener('online', checkForUpdate);
  }).catch(() => {});
}
