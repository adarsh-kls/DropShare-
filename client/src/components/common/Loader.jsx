import React from 'react';

export default function Loader({ children = 'Loading…' }) {
  return <span className="form-hint" role="status" aria-live="polite">{children}</span>;
}
