import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
vi.mock('./lib/supabase', () => ({ supabase: null }));
import { AccountGuard, ProfileSetup } from './App';
import { AuthContext, initialAuth, type AuthState } from './context/AuthContext';
import { Avatar, animals } from './components/Avatar';
import { validateProfile, saveProfile } from './lib/account';
const profile = { user_id: 'a', display_name: 'Alice', animal: 'bunny' as const, color: '#E9A6AF', created_at: '' };
function render(state: Partial<AuthState>, path = '/') {
  return renderToString(<MemoryRouter initialEntries={[path]}><AuthContext.Provider value={{ state: { ...initialAuth, loading: false, ...state }, setProfile: vi.fn(), retry: vi.fn() }}><AccountGuard /></AuthContext.Provider></MemoryRouter>);
}
describe('Avatar', () => {
  it('renders all four animals as distinct SVG avatars', () => {
    for (const animal of animals) {
      const html = renderToString(<Avatar animal={animal} color="#99B7D2" size={64} />);
      expect(html).toContain('<svg');
      expect(html).toContain(`${animal} avatar`);
      expect(html).toContain('width="64"');
    }
    expect(new Set(animals.map(animal => renderToString(<Avatar animal={animal} color="#99B7D2" />))).size).toBe(4);
  });
});
describe('Account guard (mocked Supabase, no network)', () => {
  it('shows login when signed out', () => { expect(render({})).toContain('Log in'); });
  it('shows setup without profile', () => { expect(render({ userId: 'a', member: true })).toContain('Make yourself at home'); });
  it('denies nonmembers even if they have a profile', () => { const html = render({ userId: 'a', member: false, profile }); expect(html).toContain('This account isn&#x27;t on the list'); expect(html).toContain('Log out'); expect(html).not.toContain('Notebook pages'); });
  it('shows home for a member with profile', () => { const html = render({ userId: 'a', member: true, profile }, '/shopping'); expect(html).toContain('Mine'); expect(html).toContain('Partner'); expect(html).toContain('Together'); });
  it('uses the partner name', () => { expect(render({ userId: 'a', member: true, profile, partner: { ...profile, user_id: 'b', display_name: 'Bob' } }, '/shopping/partner')).toContain('<h1>Bob</h1>'); });
  it('uses the partner color for the partner tab and the account color for Together', () => {
    const partner = { ...profile, user_id: 'b', display_name: 'Bob', color: '#99B7D2' };
    const state = { userId: 'a', member: true, profile, partner };
    expect(render(state, '/shopping/partner')).toContain('--personal:#99B7D2');
    expect(render(state, '/shopping/together')).toContain(`--personal:${profile.color}`);
  });
  it('keeps data errors distinct from nonmembership', () => { expect(render({ userId: 'a', error: 'Network unavailable' })).toContain('Try again'); });
  it('keeps the guard closed while loading', () => { expect(render({ loading: true })).not.toContain('Log in'); });
});
describe('Profile validation', () => {
  it('accepts a display name of exactly 80 characters', () => expect(validateProfile({ ...profile, display_name: 'a'.repeat(80) })).toBe(true));
  it.each(['', '   ', '\n\t', 'a'.repeat(81)])('rejects invalid name %j before writing', async display_name => { const input = { ...profile, display_name }; expect(validateProfile(input)).toBe(false); await expect(saveProfile('a', input)).rejects.toThrow('Please enter a name'); });
  it('disables saving an empty name', () => { const html = renderToString(<MemoryRouter><AuthContext.Provider value={{ state: { ...initialAuth, loading: false, userId: 'a', member: true }, setProfile: vi.fn(), retry: vi.fn() }}><ProfileSetup /></AuthContext.Provider></MemoryRouter>); expect(html).toContain('disabled=""'); expect(html).toContain('required=""'); });
});
