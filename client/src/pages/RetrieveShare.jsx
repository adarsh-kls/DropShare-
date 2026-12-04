import React from 'react';
import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ArrowRight, Copy, ExternalLink } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout.jsx';
import PasswordForm from '../components/retrieve/PasswordForm.jsx';
import ContentPreview from '../components/retrieve/ContentPreview.jsx';
import FileCard from '../components/retrieve/FileCard.jsx';
import RetrieveForm from '../components/retrieve/RetrieveForm.jsx';
import { downloadAllFiles, getFileDownloadInfo, getImagePreviewInfo, retrieveShare, verifySharePassword } from '../services/shareService.js';

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement('textarea');
  field.value = value;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Copy did not work in this browser.');
}

export default function RetrievePage() {
  const [searchParams] = useSearchParams();
  const [codeword, setCodeword] = useState(searchParams.get('codeword') ?? '');
  const [share, setShare] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [previewUrls, setPreviewUrls] = useState({});
  const [failedPreviews, setFailedPreviews] = useState({});
  const [downloadingFileId, setDownloadingFileId] = useState('');
  const [fileError, setFileError] = useState('');
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [accessToken, setAccessToken] = useState('');

  useEffect(() => {
    if (!share?.files?.length) return undefined;
    let cancelled = false;
    setPreviewUrls({});
    setFailedPreviews({});
    Promise.all(share.files.filter((file) => file.isImage).map(async (file) => {
      try {
        const access = await getImagePreviewInfo(share.codeword, file.fileId, accessToken);
        if (!cancelled) setPreviewUrls((current) => ({ ...current, [file.fileId]: access.downloadUrl }));
      } catch {
        if (!cancelled) setFailedPreviews((current) => ({ ...current, [file.fileId]: true }));
      }
    }));
    return () => { cancelled = true; };
  }, [share, accessToken]);

  async function handleSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setShare(null);
    setPasswordRequired(false);
    setAccessToken('');
    setPassword('');
    try {
      const retrieved = await retrieveShare(codeword.trim());
      setAccessToken(retrieved.accessToken ?? '');
      setShare(retrieved);
    } catch (requestError) {
      if (requestError.code === 'PASSWORD_REQUIRED') setPasswordRequired(true);
      else setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      const access = await verifySharePassword(codeword.trim(), password);
      const retrieved = await retrieveShare(codeword.trim(), access.accessToken);
      setAccessToken(access.accessToken);
      setShare(retrieved);
      setPasswordRequired(false);
      setPassword('');
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }

  async function handleCopy() {
    try {
      await copyText(share.content.text);
      setCopyMessage('Text copied.');
    } catch {
      setCopyMessage('Could not copy text. Select it to copy manually.');
    }
  }

  async function handleDownload(file) {
    setFileError('');
    setDownloadingFileId(file.fileId);
    try {
      const access = await getFileDownloadInfo(share.codeword, file.fileId, accessToken);
      const link = document.createElement('a');
      link.href = access.downloadUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.append(link);
      link.click();
      link.remove();
    } catch (requestError) {
      setFileError(requestError.message);
    } finally {
      setDownloadingFileId('');
    }
  }

  return (
    <AppLayout>
      <section className="form-page">
        <Link to="/" className="back-link"><ArrowLeft size={15} /> Back home</Link>
        <div className="eyebrow"><span className="status-dot" /> PICK UP A SHARE</div>
        <h1>Retrieve your<br /><span>shared content.</span></h1>
        <p className="hero-copy">Enter the codeword you received to view and download its shared content.</p>
        <RetrieveForm onSubmit={handleSubmit}>
          <label htmlFor="retrieve-code">ACCESS CODEWORD</label>
          <div className="form-input-row">
            <input id="retrieve-code" value={codeword} onChange={(event) => setCodeword(event.target.value)} minLength={4} maxLength={32} required placeholder="e.g. amber-forest-42" />
            <button className="icon-button" type="submit" disabled={loading}>{loading ? '…' : <ArrowRight size={18} />}</button>
          </div>
        {error && <p className="form-error" role="alert">{error}</p>}
          {loading && <p className="form-hint">Looking for your share…</p>}
        </RetrieveForm>

      {passwordRequired && !share && <PasswordForm password={password} onPasswordChange={setPassword} showPassword={showPassword} onToggleVisibility={() => setShowPassword((shown) => !shown)} onSubmit={handlePasswordSubmit} error={error} loading={loading} />}

        {share && <ContentPreview>
          <div className="preview-heading"><div><p className="form-hint">SHARED BY CODEWORD</p><h2>{share.codeword}</h2></div><div className="share-meta"><p className="form-hint">Created {new Date(share.createdAt).toLocaleString()}</p><p className="form-hint">Expires {new Date(share.expiresAt).toLocaleString()}</p>{share.maxDownloads != null && <p className="form-hint">Downloads used: {share.downloadCount ?? 0} of {share.maxDownloads}</p>}</div></div>
          {share.content.text && <div className="shared-text"><div className="preview-heading"><h3>Text</h3><button className="quiet-button" onClick={handleCopy} type="button"><Copy size={14} /> Copy text</button></div><p>{share.content.text}</p>{copyMessage && <p className="form-hint" role="status">{copyMessage}</p>}</div>}
          {share.content.links.length > 0 && <div className="shared-links"><h3>Links</h3>{share.content.links.map((url) => <a key={url} href={url} target="_blank" rel="noopener noreferrer"><span>{url}</span><ExternalLink size={15} /></a>)}</div>}
          {share.files?.length > 0 && <div className="shared-files">
            <div className="preview-heading"><h3>Files ({share.files.length})</h3>{share.files.length > 1 && <button className="quiet-button" type="button" onClick={async () => { try { await downloadAllFiles(share.codeword, accessToken); } catch (requestError) { setFileError(requestError.message); } }}><ArrowDownToLine size={14} /> Download all</button>}</div>
            {share.files.map((file) => <FileCard key={file.fileId} file={file} previewUrl={previewUrls[file.fileId]} previewFailed={failedPreviews[file.fileId]} onPreviewError={() => setFailedPreviews((current) => ({ ...current, [file.fileId]: true }))} downloading={downloadingFileId === file.fileId} onDownload={() => handleDownload(file)} />)}
            {fileError && <p className="form-error" role="alert">{fileError}</p>}
          </div>}
        </ContentPreview>}
      </section>
    </AppLayout>
  );
}
