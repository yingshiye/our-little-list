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

function render(pathname: string, search = '', hash = '', auth: Partial<typeof initialAuth> = {}) {
  const profile = { user_id: 'a', display_name: 'Alex', animal: 'cat' as const, color: '#99B7D2', created_at: '' };
  return renderToStaticMarkup(<MemoryRouter initialEntries={[{ pathname, search, hash, state: { from: { pathname: '/partner' } } }]}>
    <AuthContext.Provider value={{
      state: { ...initialAuth, loading: false, userId: 'a', member: true, profile, ...auth }, retry: vi.fn(), setProfile: vi.fn(),
    }}><AccountGuard /></AuthContext.Provider>
  </MemoryRouter>);
}

it('shows Shopping and Trips on the signed-in home', () => {
  const markup = render('/');
  const choice = markup.match(/<nav[^>]*aria-label="Choose a space"[^>]*>.*?<\/nav>/)?.[0];
  expect(choice).toMatch(/href="\/shopping"[^>]*><span class="door-title">Shopping<\/span>/);
  expect(choice).toMatch(/href="\/trips"[^>]*>All trips<\/a>/);
});

it.each([
  { auth: { userId: null, member: false, profile: null }, heading: 'Log in' },
  { auth: { member: false }, heading: 'This account isn&#x27;t on the list' },
  { auth: { loading: true }, heading: 'Opening your notebook' },
  { auth: { error: 'Failed' }, heading: 'Could not open your notebook' },
])('omits the section sidebar when showing $heading', ({ auth, heading }) => {
  const markup = render('/trips/example', '', '', auth);
  expect(markup).toContain(heading);
  expect(markup).not.toContain('aria-label="Sections"');
});

it.each(['/partner', '/together', '/settings', '/activities/new', '/items/old-id'])('redirects old address %s and preserves search, hash, and state', path => {
  const markup = render(path, '?from=bookmark', '#price');
  expect(markup).toContain(`{&quot;pathname&quot;:&quot;/shopping${path}&quot;,`);
  expect(markup).toContain('&quot;search&quot;:&quot;?from=bookmark&quot;,&quot;hash&quot;:&quot;#price&quot;');
  expect(markup).toContain('data-replace="true"');
  expect(markup).toContain('data-state="{&quot;from&quot;:{&quot;pathname&quot;:&quot;/partner&quot;}}"');
});
