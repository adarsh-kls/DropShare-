import React, { useEffect } from 'react';
import Home from './Home.jsx';

// The share creator currently lives in the home screen; this route opens that
// same flow and scrolls directly to its form.
export default function CreateShare() {
  useEffect(() => { document.getElementById('create-share')?.scrollIntoView({ behavior: 'smooth' }); }, []);
  return <Home />;
}
