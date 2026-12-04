import React from 'react';
import { Link } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout.jsx';

export default function NotFoundPage() {
  return <AppLayout><section className="form-page not-found"><div className="eyebrow">404 · PAGE NOT FOUND</div><h1>This link went<br /><span>nowhere.</span></h1><p className="hero-copy">That page doesn’t exist. You can create a share or retrieve one with a codeword.</p><div className="not-found-actions"><Link className="primary-button" to="/">Create a share</Link><Link className="quiet-button" to="/retrieve">Retrieve a share</Link></div></section></AppLayout>;
}
