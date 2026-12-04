import React from 'react';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';

export default function PasswordForm({ password, onPasswordChange, showPassword, onToggleVisibility, onSubmit, error, loading }) {
  return <form className="form-card retrieve-form password-form" onSubmit={onSubmit}><label htmlFor="retrieve-password">SHARE PASSWORD</label><div className="password-row"><input id="retrieve-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => onPasswordChange(event.target.value)} autoComplete="current-password" required /><button type="button" className="quiet-button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={onToggleVisibility}>{showPassword ? <EyeOff size={15} /> : <Eye size={15} />}</button></div>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button" type="submit" disabled={loading}>{loading ? 'Verifying…' : 'Unlock share'} <ArrowRight size={15} /></button></form>;
}
