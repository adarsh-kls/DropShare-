import React, { useEffect, useState } from 'react';
import { ArrowUpRight, KeyRound, Moon, Sun } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';

export default function Navbar() {
  const [dark, setDark] = useState(() => localStorage.getItem('dropshare-theme') === 'dark' || localStorage.getItem('dropkey-theme') === 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('dropshare-theme', dark ? 'dark' : 'light');
  }, [dark]);
  return <header className="topbar"><Link className="brand" to="/" aria-label="DropShare home"><span className="brand-mark"><KeyRound size={18} /></span>DropShare</Link><nav className="main-nav" aria-label="Main navigation"><NavLink to="/" end>Create Share</NavLink><NavLink to="/retrieve">Retrieve Share</NavLink><a href="/#how-it-works">How It Works</a></nav><div className="nav-actions"><Link className="top-link" to="/delete">Delete a share <ArrowUpRight size={15} /></Link><button className="theme-toggle" type="button" aria-label={`Switch to ${dark ? 'light' : 'dark'} theme`} onClick={() => setDark((value) => !value)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button></div></header>;
}
