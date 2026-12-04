import React from 'react';
import Navbar from './Navbar.jsx';
import Footer from './Footer.jsx';

export default function AppLayout({ children }) {
  return <div className="app-shell"><Navbar /><main>{children}</main><Footer /></div>;
}
