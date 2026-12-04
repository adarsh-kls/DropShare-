import React, { useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout.jsx';
import { deleteShare } from '../services/shareService.js';

export default function DeleteSharePage() {
  const [codeword, setCodeword] = useState('');
  const [deletionToken, setDeletionToken] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!window.confirm('Delete this share now? Recipients will lose access, and this cannot be undone.')) return;
    setLoading(true);
    setError('');
    setMessage('');
    try {
      await deleteShare(codeword.trim(), deletionToken.trim());
      setMessage('Share deleted. Its S3 files were removed.');
      setDeletionToken('');
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }

  return <AppLayout><section className="form-page"><Link to="/" className="back-link"><ArrowLeft size={15} /> Back home</Link><div className="eyebrow"><span className="status-dot" /> SHARE OWNER CONTROLS</div><h1>Delete a<br /><span>shared item.</span></h1><p className="hero-copy">Enter the codeword and private deletion token shown when the share was created.</p><form className="form-card retrieve-form" onSubmit={handleSubmit}><label htmlFor="delete-code">CODEWORD</label><input id="delete-code" value={codeword} onChange={(event) => setCodeword(event.target.value)} minLength={4} maxLength={32} required autoComplete="off" /><label htmlFor="delete-token">PRIVATE DELETION TOKEN</label><input id="delete-token" value={deletionToken} onChange={(event) => setDeletionToken(event.target.value)} required autoComplete="off" spellCheck="false" /><p className="form-hint">The deletion token is sent in a request header and is never placed in the URL.</p>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-hint" role="status">{message}</p>}<button className="primary-button" type="submit" disabled={loading}>{loading ? 'Deleting…' : 'Delete share'} <ArrowRight size={15} /></button></form></section></AppLayout>;
}
