import React from 'react';

export default function ContentPreview({ children }) {
  return <section className="form-card preview-card" aria-live="polite">{children}</section>;
}
