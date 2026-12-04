import React from 'react';

export default function RetrieveForm({ children, onSubmit, className = 'form-card retrieve-form' }) {
  return <form className={className} onSubmit={onSubmit}>{children}</form>;
}
