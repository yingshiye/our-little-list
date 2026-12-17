import { useEffect, useRef, useState, type FormEvent, type CSSProperties, type ReactNode } from 'react';
import { LayoutGroup, MotionConfig, motion } from 'motion/react';
import { Link, NavLink, Route, Routes, Navigate, Outlet, matchPath, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { OfflineStatus, OfflineTripsProvider } from './context/OfflineTripsContext';
import { authSpikePath, signIn, signOut, saveProfile, validateProfile } from './lib/account';
import { browserOffline } from './lib/offline-network';
import { Notebook, NotebookSkeleton } from './components/Notebook';
import { Avatar, animals, colors, defaultColors } from './components/Avatar';
import type { Profile, ProfileInput } from './lib/types';
import { layout } from './motion';
import { WritingControl } from './components/MotionFeedback';
import { FocusError, useFeedback } from './components/Feedback';
import { RouteScroll } from './components/RouteScroll';
import { HomeBrand, SectionSidebar } from './components/SectionSidebar';
import { TripListPage, TripRoute } from './components/Trips';
import { HomeSpaces } from './components/Home';
import { AuthSpike } from './components/AuthSpike';
const message = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.';
function Logout() {
  const [error, setError] = useState('');
  const { state } = useAuth();
  return <><button onClick={() => { void signOut(state.offline || browserOffline() ? 'local' : undefined).catch(e => setError(message(e))); }}>Log out</button>{error && <FocusError message={error} />}</>;
}
export function Login() {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await signIn(email.trim(), password); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <main className="paper narrow login-page"><img className="login-logo" src="/logo.svg" alt="" width="88" height="88" /><h1>our little list</h1>
    <form onSubmit={submit}><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
      <label htmlFor="password">Password</label><input id="password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
      <button className="primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>{error && <FocusError message={error} />}</form></main>;
}
export function ProfileSetup() {
  const { state, setProfile } = useAuth(); const navigate = useNavigate();
  const offline = state.offline || browserOffline();
  const button = useRef<HTMLButtonElement>(null);
  const notice = useFeedback();
  const { state: routeState } = useLocation();
  useEffect(() => {
    if (routeState?.profileSaved) {
      notice.show();
      button.current?.focus({ preventScroll: true });
    }
  }, [routeState]);
  const [input, setInput] = useState<ProfileInput>(state.profile ?? { display_name: '', animal: 'bunny', color: defaultColors.bunny });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy || state.offline || browserOffline()) return; notice.clear(); if (!validateProfile(input) || !state.userId) { setError('Enter a name (1–80 characters).'); return; }
    setBusy(true); setError('');
    try { const profile = await saveProfile(state.userId, input);
      if (!state.profile) navigate('/profile', { replace: true, state: { profileSaved: true, fromChoice: true } });
      setProfile(profile); notice.show(); button.current?.focus({ preventScroll: true }); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const home = routeState?.fromChoice;
  return <main className="paper narrow profile-page">
    {state.profile && <><SectionSidebar portrait={input} /><header className="wide-brand"><HomeBrand /></header>
      <button type="button" className="profile-back" onClick={() => navigate(home ? '/' : '/shopping')}>{home ? '← Home' : '← Shopping'}</button></>}
    <div className="profile-head">
      <div className="profile-portrait"><Avatar {...input} size={108} /></div>
      {state.profile
        ? <h1><span className="highlight" style={{ '--personal': input.color } as CSSProperties}>{input.display_name.trim() || 'Your name'}</span></h1>
        : <h1>Make yourself at home</h1>}
    </div>
    <form onSubmit={submit}><label htmlFor="name">Your name</label><input id="name" required maxLength={80} autoComplete="nickname" value={input.display_name} onChange={e => setInput({ ...input, display_name: e.target.value })} />
      <fieldset><legend>Animal</legend><div className="choices animal-picks">{animals.map(animal => <button type="button" key={animal} aria-label={animal} aria-pressed={input.animal === animal} onClick={() => setInput({ ...input, animal, color: defaultColors[animal] })}><Avatar animal={animal} color={defaultColors[animal]} /></button>)}</div></fieldset>
      <fieldset><legend>Your color marks your pages, wishes and ticks</legend><div className="choices color-picks">{colors.map(color => <button className="swatch" type="button" key={color} aria-label={`Color ${color}`} aria-pressed={input.color === color} onClick={() => setInput({ ...input, color })}><span style={{ backgroundColor: color }}>{input.color === color ? '✓' : ''}</span></button>)}</div></fieldset>
      <WritingControl busy={busy}><button ref={button} className="primary" aria-disabled={busy} disabled={offline || !validateProfile(input)} aria-description={busy ? 'Saving…' : undefined}>Save profile</button></WritingControl>{notice.feedback}{error && <FocusError message={error} />}
    </form><div className="profile-logout"><Logout /></div></main>;
}
function NotebookTab({ to, children }: { to: string; children: ReactNode }) {
  return <NavLink to={to} end={to === '/shopping'}>{({ isActive }) => <>
    <span className="tab-label">{children}</span>
    {isActive && <motion.span className="tab-underline" layoutId="notebook-tab" transition={layout} aria-hidden="true" />}
  </>}</NavLink>;
}
function AccountMenu({ profile, fromChoice }: { profile: Profile; fromChoice?: boolean }) {
  return <details className="account"><summary aria-label="Account menu"><Avatar animal={profile.animal} color={profile.color} /></summary><div className="menu">
    <Link to="/profile" state={fromChoice ? { fromChoice } : undefined}>Edit profile</Link><Logout />
  </div></details>;
}
function SectionSwitch() {
  return <nav className="section-switch" aria-label="Switch section"><NavLink to="/shopping">Shopping</NavLink><NavLink to="/trips">Trips</NavLink></nav>;
}
function ChoicePage() {
  const { state } = useAuth();
  return <main className="paper narrow choice-page">
    <RouteScroll />
    <SectionSidebar fromChoice />
    <header><h1 className="brand"><img src="/logo.svg" alt="" width="36" height="36" />our little list</h1><AccountMenu profile={state.profile!} fromChoice /></header>
    <HomeSpaces />
  </main>;
}
function Shopping() {
  const { state } = useAuth();
  const offline = state.offline || browserOffline();
  const notebookOpened = useRef(false);
  if (!offline) notebookOpened.current = true;
  const profile = state.profile!; const partner = state.partner?.display_name ?? 'Partner';
  const partnerColor = state.partner?.color ?? defaultColors.bear;
  const onMine = Boolean(useMatch('/shopping'));
  const onPartner = Boolean(useMatch('/shopping/partner'));
  const onTogether = Boolean(useMatch('/shopping/together'));
  const page = useMatch('/shopping/items/:id') ? 'item' : onMine || onPartner || onTogether ? 'list' : 'form';
  const colors = {
    '--personal': onPartner ? partnerColor : profile.color,
    // The Together tab belongs to both people.
    ...onTogether && { '--bar': `linear-gradient(90deg, ${profile.color} 50%, ${partnerColor} 50%)` },
  } as CSSProperties;
  return <><SectionSidebar /><div className="notebook" data-page={page} style={colors}><header className="top-bar"><HomeBrand /><SectionSwitch /><AccountMenu profile={profile} /></header>
    <LayoutGroup><nav aria-label="Notebook pages"><NotebookTab to="/shopping">Mine</NotebookTab><NotebookTab to="/shopping/partner">{partner}</NotebookTab><NotebookTab to="/shopping/together">Together</NotebookTab></nav></LayoutGroup>
    <main className="paper">
      {offline && <div className="offline-note"><p>Shopping needs a connection.</p><Link to="/trips">Go to Trips</Link></div>}
      {notebookOpened.current && <div className="shopping-content" hidden={offline}><Notebook /></div>}
    </main></div></>;
}
function TripsLayout() {
  const { state: { profile } } = useAuth();
  const onList = useMatch('/trips');
  return <>
    <SectionSidebar />
    {onList && profile
      ? <header className="top-bar trips-brand"><HomeBrand /><SectionSwitch /><AccountMenu profile={profile} /></header>
      : <header className="wide-brand trips-brand"><HomeBrand /></header>}
    <Outlet />
  </>;
}
const legacyShopping = ['/partner', '/together', '/items/:id', '/settings', '/activities/new'];

function LegacyShoppingRedirect() {
  const { pathname, search, hash, state } = useLocation();
  return <Navigate replace to={{ pathname: `/shopping${pathname}`, search, hash }} state={state} />;
}
function OpeningNotebook({ slow, retry }: { slow?: boolean; retry: () => void }) {
  const { pathname } = useLocation();
  const shoppingPath = legacyShopping.some(path => matchPath(path, pathname)) ? `/shopping${pathname}` : pathname;
  return <main className="paper notebook" aria-busy="true">
    <p role="status">{slow ? 'This is taking longer than usual.' : 'Opening your notebook…'}</p>
    {matchPath('/shopping/*', shoppingPath) && <NotebookSkeleton pathname={shoppingPath} />}
    {slow && <button onClick={retry}>Try again</button>}
  </main>;
}
export function AccountGuard() {
  const { state, slow, retry } = useAuth();
  if (state.loading) return <OpeningNotebook slow={slow} retry={retry} />;
  if (state.error) return <main className="paper narrow"><h1>Could not open your notebook</h1><p role="alert">{state.error}</p><button onClick={retry}>Try again</button>{state.userId && <Logout />}</main>;
  if (state.offline && !state.member) return <OfflineStatus />;
  if (!state.userId) return <Login />;
  if (!state.member) return <main className="paper narrow"><h1>This account isn't on the list</h1><p>Ask the notebook owner to add your account.</p><Logout /></main>;
  return <OfflineTripsProvider key={`${state.userId}:${state.spaceId}`} userId={state.userId} spaceId={state.spaceId!}>
    {state.profile ? <Routes>
      <Route path="/" element={<ChoicePage />} />
      <Route path="/profile" element={<><RouteScroll /><ProfileSetup /></>} />
      <Route path="/shopping/*" element={<Shopping />} />
      {legacyShopping.map(path => <Route key={path} path={path} element={<LegacyShoppingRedirect />} />)}
      <Route path="/trips" element={<TripsLayout />}>
        <Route index element={<TripListPage userId={state.userId} spaceId={state.spaceId!} />} />
        <Route path=":id" element={<TripRoute userId={state.userId} />} />
      </Route>
      <Route path="*" element={<><SectionSidebar /><main className="paper narrow"><RouteScroll />
        <header className="wide-brand"><HomeBrand /></header><p>Page not found.</p><Link to="/">← Home</Link>
      </main></>} />
    </Routes> : !state.offline && <ProfileSetup />}
  </OfflineTripsProvider>;
}
export default function App() {
  const onAuthSpike = useMatch(authSpikePath);
  return <MotionConfig reducedMotion="user">
    {onAuthSpike ? <AuthSpike /> : <AuthProvider><AccountGuard /></AuthProvider>}
  </MotionConfig>;
}
