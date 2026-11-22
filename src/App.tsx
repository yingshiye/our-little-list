import { useState, type FormEvent, type CSSProperties } from 'react';
import { NavLink, Route, Routes, Navigate, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { signIn, signOut, saveProfile, validateProfile } from './lib/account';
import { Avatar, animals, colors, defaultColors } from './components/Avatar';
import type { ProfileInput } from './lib/types';
const message = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Please try again.';
function Logout() {
  const [error, setError] = useState('');
  return <><button onClick={() => { void signOut().catch(e => setError(message(e))); }}>Log out</button>{error && <p role="alert">{error}</p>}</>;
}
export function Login() {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await signIn(email.trim(), password); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <main className="paper narrow"><p className="eyebrow">a little space for two</p><h1>our little list</h1><p>Welcome back. Your notebook is waiting.</p>
    <form onSubmit={submit}><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
      <label htmlFor="password">Password</label><input id="password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
      <button disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>{error && <p role="alert">{error}</p>}</form></main>;
}
export function ProfileSetup() {
  const { state, setProfile } = useAuth(); const navigate = useNavigate();
  const [input, setInput] = useState<ProfileInput>(state.profile ?? { display_name: '', animal: 'bunny', color: defaultColors.bunny });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!validateProfile(input) || !state.userId) { setError('Please enter a name (1–80 characters).'); return; }
    setBusy(true); setError('');
    try { setProfile(await saveProfile(state.userId, input)); navigate('/', { replace: true }); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <main className="paper narrow"><h1>{state.profile ? 'Your little portrait' : 'Make yourself at home'}</h1><Avatar {...input} size={100} />
    <form onSubmit={submit}><label htmlFor="name">Your name</label><input id="name" required maxLength={80} autoComplete="nickname" value={input.display_name} onChange={e => setInput({ ...input, display_name: e.target.value })} />
      <fieldset><legend>Choose an animal</legend><div className="choices">{animals.map(animal => <button type="button" key={animal} aria-label={animal} aria-pressed={input.animal === animal} onClick={() => setInput({ ...input, animal, color: defaultColors[animal] })}><Avatar animal={animal} color={defaultColors[animal]} /></button>)}</div></fieldset>
      <fieldset><legend>Your color</legend><div className="choices">{colors.map(color => <button className="swatch" type="button" key={color} aria-label={`Color ${color}`} aria-pressed={input.color === color} style={{ background: color }} onClick={() => setInput({ ...input, color })}>{input.color === color ? '✓' : ''}</button>)}</div></fieldset>
      <button disabled={busy || !validateProfile(input)}>{busy ? 'Saving…' : 'Save profile'}</button>{error && <p role="alert">{error}</p>}
    </form>{state.profile && <button onClick={() => navigate('/')}>Back to notebook</button>}<Logout /></main>;
}
function Home() {
  const { state } = useAuth(); const profile = state.profile!; const partner = state.partner?.display_name ?? 'Partner';
  return <div className="notebook" style={{ '--personal': profile.color } as CSSProperties}><header><span className="brand">our little list</span><details className="account"><summary aria-label="Account menu"><Avatar animal={profile.animal} color={profile.color} /></summary><div className="menu"><NavLink to="/profile">Edit profile</NavLink><Logout /></div></details></header>
    <nav aria-label="Notebook pages"><NavLink to="/" end>Mine</NavLink><NavLink to="/partner">{partner}</NavLink><NavLink to="/together">Together</NavLink></nav>
    <main className="paper"><Routes><Route path="/" element={<><h1>Mine</h1><p>A little room for all your wishes.</p></>} /><Route path="/partner" element={<><h1>{partner}</h1><p>Their wishes will find a home here.</p></>} /><Route path="/together" element={<><h1>Together</h1><p>Our plans, side by side.</p></>} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></main></div>;
}
export function AccountGuard() {
  const { state, retry } = useAuth();
  if (state.loading) return <main role="status">Opening your notebook…</main>;
  if (state.error) return <main className="paper narrow"><h1>Could not open your notebook</h1><p role="alert">{state.error}</p><button onClick={retry}>Try again</button>{state.userId && <Logout />}</main>;
  if (!state.userId) return <Login />;
  if (!state.member) return <main className="paper narrow"><h1>This account isn't on the list</h1><p>Please ask the notebook owner to add your account.</p><Logout /></main>;
  if (!state.profile) return <ProfileSetup />;
  return <Routes><Route path="/profile" element={<ProfileSetup />} /><Route path="*" element={<Home />} /></Routes>;
}
export default function App() { return <AuthProvider><AccountGuard /></AuthProvider>; }
