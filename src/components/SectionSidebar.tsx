import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import type { ProfileInput } from '../lib/types';
import { Avatar } from './Avatar';

export function HomeBrand() {
  return <Link className="brand" to="/" aria-label="our little list home">
    <img src="/logo.svg" alt="" width="36" height="36" />our little list
  </Link>;
}

export function SectionSidebar({ portrait, fromChoice }: {
  portrait?: ProfileInput;
  fromChoice?: boolean;
}) {
  const { state: { profile } } = useAuth();
  if (!profile) return null;
  return <nav className="section-sidebar" aria-label="Sections">
    <NavLink to="/shopping">Shopping</NavLink>
    <NavLink to="/trips">Trips</NavLink>
    <NavLink className="sidebar-profile" to="/profile" aria-label="Your profile" state={fromChoice ? { fromChoice } : undefined}>
      <Avatar {...(portrait ?? profile)} size={40} />
    </NavLink>
  </nav>;
}
