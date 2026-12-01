import { afterEach, expect, it, vi } from 'vitest';
import { registerOfflineShell } from './offline-shell';

afterEach(() => vi.unstubAllGlobals());

function shell() {
  const update = vi.fn().mockResolvedValue(undefined);
  const worker = Object.assign(new EventTarget(), {
    controller: null as object | null,
    register: vi.fn().mockResolvedValue({ update }),
  });
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: vi.fn() });
  const reload = vi.fn();
  vi.stubGlobal('navigator', { serviceWorker: worker });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload } }));
  function activateWorker() {
    worker.controller = {};
    worker.dispatchEvent(new Event('controllerchange'));
  }
  return { worker, document, update, reload, activateWorker };
}

it('activates updates automatically and defers reload while a dialog is open', async () => {
  const { worker, document, update, reload, activateWorker } = shell();
  registerOfflineShell();
  await Promise.resolve();
  expect(worker.register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
  activateWorker();
  expect(reload).not.toHaveBeenCalled();
  document.querySelector.mockReturnValue({});
  activateWorker();
  expect(reload).not.toHaveBeenCalled();
  document.querySelector.mockReturnValue(null);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(update).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledOnce();
});

it('defers reload while an edited inline form is still mounted', async () => {
  const { document, reload, activateWorker } = shell();
  const form = { isConnected: true };
  class Field { closest() { return form; } }
  vi.stubGlobal('Element', Field);
  registerOfflineShell();
  await Promise.resolve();
  activateWorker();
  const input = new Event('input');
  Object.defineProperty(input, 'target', { value: new Field() });
  document.dispatchEvent(input);
  activateWorker();
  expect(reload).not.toHaveBeenCalled();
  form.isConnected = false;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reload).toHaveBeenCalledOnce();
});
