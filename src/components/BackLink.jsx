import { useLocation, useNavigate } from 'react-router-dom';
import { backTarget } from '../lib/navstack';

// "Back": to the page you came from in the app (with its filters), or else to the main tab of the section this page belongs to.
export default function BackLink({ fallback, label, className = 'back' }) {
  const loc = useLocation();
  const navigate = useNavigate();
  const t = backTarget(loc, fallback);
  if (!t) return null;
  const text = label ?? `Back to ${t.label}`;
  return (
    <a href={t.path} className={className} onClick={(e) => { e.preventDefault(); if (t.steps) navigate(-1); else navigate(t.path); }}>
      <span aria-hidden="true">← </span>{text}
    </a>
  );
}
