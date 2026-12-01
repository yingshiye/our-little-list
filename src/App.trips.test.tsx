import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, type NavigateProps } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AccountGuard } from './App';
import { AuthContext, initialAuth } from './context/AuthContext';

vi.mock('react-router-dom', async importOriginal => ({
  ...await importOriginal<typeof import('react-router-dom')>(),
  Navigate: ({ to, replace, state }: NavigateProps) =>
    <output data-target={JSON.stringify(to)} data-replace={replace} data-state={JSON.stringify(state)} />,
}));

function render(pathname: string, search = '', hash = '') {
  const profile = { user_id: 'a', display_name: 'Alex', animal: 'cat' as const, color: '#99B7D2', created_at: '' };
  return renderToStaticMarkup(<MemoryRouter initialEntries={[{ pathname, search, hash, state: { from: { pathname: '/partner' } } }]}>
    <AuthContext.Provider value={{
      state: { ...initialAuth, loading: false, userId: 'a', member: true, profile }, retry: vi.fn(), setProfile: vi.fn(),
    }}><AccountGuard /></AuthContext.Provider>
  </MemoryRouter>);
}

it('shows Shopping and Trips on the signed-in home', () => {
  const markup = render('/');
  expect(markup).toMatch(/href="\/shopping"[^>]*>Shopping<\/a>/);
  expect(markup).toMatch(/href="\/trips"[^>]*>Trips<\/a>/);
});

it.each(['/partner', '/together', '/settings', '/activities/new', '/items/old-id'])('redirects old address %s and preserves search, hash, and state', path => {
  const markup = render(path, '?from=bookmark', '#price');
  expect(markup).toContain(`{&quot;pathname&quot;:&quot;/shopping${path}&quot;,`);
  expect(markup).toContain('&quot;search&quot;:&quot;?from=bookmark&quot;,&quot;hash&quot;:&quot;#price&quot;');
  expect(markup).toContain('data-replace="true"');
  expect(markup).toContain('data-state="{&quot;from&quot;:{&quot;pathname&quot;:&quot;/partner&quot;}}"');
});
