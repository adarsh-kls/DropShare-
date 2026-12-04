import React from 'react';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpFromLine, Copy, Eye, EyeOff, FileArchive, FileImage, FileText, Link2, ShieldCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout.jsx';
import { createShare } from '../services/shareService.js';
import FileDropzone from '../components/share/FileDropzone.jsx';
import FileList from '../components/share/FileList.jsx';
import ShareSuccess from '../components/share/ShareSuccess.jsx';
import ShareForm from '../components/share/ShareForm.jsx';

const contentTypes = [
  { icon: FileText, label: 'Text & code' },
  { icon: Link2, label: 'Links' },
  { icon: FileImage, label: 'Images & files' },
];

const maxFiles = 10;
const maxFileBytes = 25 * 1024 * 1024;
const maxTotalBytes = 100 * 1024 * 1024;
const acceptedExtensions = '.jpg,.jpeg,.png,.webp,.gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip';
const clientMimeByExtension = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain', '.zip': 'application/zip',
};

function isSupportedClientFile(file) {
  const extension = `.${file.name.split('.').pop().toLowerCase()}`;
  const expectedMime = clientMimeByExtension[extension];
  return expectedMime && (!file.type || file.type === 'application/octet-stream' || file.type === expectedMime || (extension === '.zip' && file.type === 'application/x-zip-compressed'));
}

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

export default function HomePage() {
  const [text, setText] = useState('');
  const [links, setLinks] = useState(['']);
  const [codeword, setCodeword] = useState('');
  const [expirationHours, setExpirationHours] = useState(24);
  const [passwordProtected, setPasswordProtected] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isOneTime, setIsOneTime] = useState(false);
  const [maxDownloads, setMaxDownloads] = useState('');
  const [share, setShare] = useState(null);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [files, setFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInput = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  useEffect(() => () => filesRef.current.forEach(({ previewUrl }) => previewUrl && URL.revokeObjectURL(previewUrl)), []);
  useEffect(() => {
    if (!share?.deletionToken) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [share]);

  const selectedBytes = files.reduce((total, item) => total + item.file.size, 0);

  function addFiles(fileList) {
    const incoming = Array.from(fileList);
    const nextTotal = selectedBytes + incoming.reduce((total, file) => total + file.size, 0);
    if (files.length + incoming.length > maxFiles) {
      setError(`Choose up to ${maxFiles} files at a time.`);
      return;
    }
    if (incoming.some((file) => !isSupportedClientFile(file))) {
      setError('That file type is not supported. Choose an image, document, text file, or ZIP archive.');
      return;
    }
    if (incoming.some((file) => file.size > maxFileBytes)) {
      setError('Each file must be 25 MB or smaller.');
      return;
    }
    if (nextTotal > maxTotalBytes) {
      setError('The combined files must be 100 MB or smaller.');
      return;
    }
    setError('');
    setFiles((current) => [...current, ...incoming.map((file) => ({
      id: crypto.randomUUID(),
      file,
      previewUrl: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) ? URL.createObjectURL(file) : null,
    }))]);
  }

  function removeFile(fileId) {
    setFiles((current) => {
      const removed = current.find((item) => item.id === fileId);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((item) => item.id !== fileId);
    });
  }

  function changeLink(index, value) {
    setLinks((oldLinks) => oldLinks.map((link, itemIndex) => itemIndex === index ? value : link));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setShare(null);
    setLoading(true);
    try {
      if (passwordProtected && password !== passwordConfirm) throw new Error('Passwords do not match.');
      const cleanLinks = links.map((link) => link.trim()).filter(Boolean);
      setUploadProgress(0);
      setShare(await createShare(
        { codeword, content: { text, links: cleanLinks }, expirationHours: Number(expirationHours), password: passwordProtected ? password : undefined, isOneTime, maxDownloads: maxDownloads || undefined },
        files,
        (event) => event.total && setUploadProgress(Math.round((event.loaded * 100) / event.total)),
      ));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy() {
    try {
      await copyText(share.codeword);
      setCopyMessage('Codeword copied.');
    } catch {
      setCopyMessage('Could not copy. Select the codeword to copy it manually.');
    }
  }

  async function handleCopyDeletionToken() {
    try { await copyText(share.deletionToken); setCopyMessage('Deletion token copied. Save it somewhere safe.'); }
    catch { setCopyMessage('Copy failed. Select and save the deletion token manually.'); }
  }

  function handleStartOver() {
    if (!window.confirm('Have you saved the deletion token? It cannot be recovered after you leave this page.')) return;
    setShare(null);
    setCopyMessage('');
  }

  return (
    <AppLayout>
      <section className="hero">
        <div className="eyebrow"><span className="status-dot" /> YOUR DEVICES, IN SYNC</div>
        <h1>Share anything.<br /><span>Retrieve anywhere.</span></h1>
        <p className="hero-copy">Transfer text, files, images and links between devices with a simple access code. No accounts. No setup.</p>
        <div className="content-types">{contentTypes.map(({ icon: Icon, label }) => <span key={label}><Icon size={15} />{label}</span>)}</div>
        <div className="hero-actions"><a className="primary-button" href="#create-share">Create a share <ArrowRight size={16} /></a><Link className="secondary-button" to="/retrieve">Retrieve a share</Link></div>
        <div className="share-illustration" aria-label="Create content, share a codeword, retrieve anywhere"><span className="illustration-file"><FileText size={20} /><b>Your content</b><small>Text · files · links</small></span><span className="illustration-line" aria-hidden="true">→</span><span className="illustration-code"><small>YOUR CODEWORD</small><b>amber-forest</b></span><span className="illustration-line" aria-hidden="true">→</span><span className="illustration-device"><ShieldCheck size={20} /><b>Ready anywhere</b><small>Private until expiry</small></span></div>
      </section>

      <section className="actions" id="create-share" aria-label="Share or retrieve content">
        <section className="action-card share-card">
          <div className="card-topline"><span className="card-icon"><ArrowUpFromLine size={19} /></span><span className="step-number">01</span></div>
          <h2>Create a share</h2>
          <p className="card-description">Add text, links, files or images, then choose a codeword to share.</p>
          {!share ? <ShareForm onSubmit={handleSubmit}>
            <label htmlFor="share-text">TEXT <span className="optional">(optional if you add a link)</span></label>
            <textarea id="share-text" value={text} maxLength={100000} onChange={(event) => setText(event.target.value)} placeholder="Write a note or paste text…" />
            <label>WEBSITE LINKS</label>
            <div className="link-list">{links.map((link, index) => <div className="link-field" key={index}><input type="url" value={link} onChange={(event) => changeLink(index, event.target.value)} placeholder="https://example.com" aria-label={`Website link ${index + 1}`} />{links.length > 1 && <button className="remove-link" type="button" aria-label="Remove link" onClick={() => setLinks((oldLinks) => oldLinks.filter((_, itemIndex) => itemIndex !== index))}><X size={15} /></button>}</div>)}</div>
            {links.length < 20 && <button className="add-link" type="button" onClick={() => setLinks((oldLinks) => [...oldLinks, ''])}>+ Add another link</button>}
            <label>FILES & IMAGES</label>
            <FileDropzone accept={acceptedExtensions} isDragging={isDragging} onDragChange={setIsDragging} onFiles={addFiles} />
            <FileList files={files} onRemove={removeFile} />
            <label htmlFor="share-code">CUSTOM CODEWORD</label>
            <input id="share-code" value={codeword} onChange={(event) => setCodeword(event.target.value)} minLength={4} maxLength={32} pattern="[A-Za-z0-9_-]{4,32}" required placeholder="e.g. amber-forest-42" />
            <p className="form-hint">Use 4–32 letters, numbers, _ or -. Guessable codewords are not suitable for confidential content.</p>
            <label className="security-option"><input type="checkbox" checked={passwordProtected} onChange={(event) => setPasswordProtected(event.target.checked)} /> Protect this share with a password</label>
            {passwordProtected && <div className="security-fields"><label htmlFor="share-password">SHARE PASSWORD</label><div className="password-row"><input id="share-password" type={showPassword ? 'text' : 'password'} value={password} minLength={10} maxLength={128} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} required placeholder="At least 10 characters" /><button type="button" className="quiet-button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((shown) => !shown)}>{showPassword ? <EyeOff size={15} /> : <Eye size={15} />}</button></div><label htmlFor="share-password-confirm">CONFIRM PASSWORD</label><input id="share-password-confirm" type={showPassword ? 'text' : 'password'} value={passwordConfirm} maxLength={128} autoComplete="new-password" onChange={(event) => setPasswordConfirm(event.target.value)} required placeholder="Enter the password again" /></div>}
            <label className="security-option"><input type="checkbox" checked={isOneTime} onChange={(event) => setIsOneTime(event.target.checked)} /> Allow one successful retrieval</label>
            <label htmlFor="max-downloads">MAXIMUM DOWNLOADS <span className="optional">(optional)</span></label>
            <input id="max-downloads" type="number" min="1" max="10000" step="1" value={maxDownloads} onChange={(event) => setMaxDownloads(event.target.value)} placeholder="No limit" />
            <label htmlFor="share-expiration">EXPIRES AFTER</label>
            <select id="share-expiration" value={expirationHours} onChange={(event) => setExpirationHours(event.target.value)}><option value="1">1 hour</option><option value="6">6 hours</option><option value="24">24 hours</option><option value="168">7 days</option></select>
            {error && <p className="form-error" role="alert">{error}</p>}
            {loading && files.length > 0 && <div className="upload-progress" role="status"><span>Uploading files… {uploadProgress}%</span><progress value={uploadProgress} max="100" /></div>}
            <button className="primary-button" type="submit" disabled={loading}>{loading ? (files.length > 0 ? 'Uploading…' : 'Creating…') : 'Create share'} <ArrowRight size={17} /></button>
          </ShareForm> : <ShareSuccess
            share={share}
            message={copyMessage}
            onCopyCodeword={handleCopy}
            onCopyDeletionToken={handleCopyDeletionToken}
            onStartOver={handleStartOver}
          />}
        </section>

        <section className="action-card retrieve-card">
          <div className="card-topline"><span className="card-icon"><Link2 size={19} /></span><span className="step-number">02</span></div>
          <h2>Retrieve a share</h2>
          <p className="card-description">Have a codeword? Enter it on the retrieval page to view and download its contents.</p>
          <Link className="primary-button retrieve-button" to="/retrieve">Enter a codeword <ArrowRight size={17} /></Link>
          <p className="button-note">No account needed, ever</p>
        </section>
      </section>

      <section className="supported-section" aria-labelledby="supported-title"><p className="section-kicker">ONE SIMPLE CODE</p><h2 id="supported-title">Everything you need to move</h2><p className="section-copy">Bring different kinds of content together in one private, temporary share.</p><div className="supported-grid"><article><FileText /><strong>Text</strong><span>Notes, snippets and more</span></article><article><FileImage /><strong>Images</strong><span>Previewable on any device</span></article><article><Link2 /><strong>Links</strong><span>Keep useful pages together</span></article><article><FileArchive /><strong>Multiple files</strong><span>Documents and archives</span></article></div></section>

      <section className="how-section" id="how-it-works"><p className="section-kicker">HOW DROPSHARE WORKS</p><h2>From here to there in four steps</h2><div className="steps-grid"><article><b>01</b><strong>Select your content</strong><span>Add text, links or files.</span></article><article><b>02</b><strong>Choose a codeword</strong><span>Set an expiry and optional protections.</span></article><article><b>03</b><strong>Share the codeword</strong><span>Send it to the person who needs it.</span></article><article><b>04</b><strong>Retrieve anywhere</strong><span>Open the share from another device.</span></article></div><div className="privacy-note"><span><ShieldCheck size={18} /></span><p><strong>Private by design.</strong> No account required. Add a password, set a short expiration, and delete the share with your private deletion token.</p><Link to="/delete">Manage a share <ArrowRight size={14} /></Link></div></section>

    </AppLayout>
  );
}
