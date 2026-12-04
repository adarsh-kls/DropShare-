import React, { useRef } from 'react';
import { UploadCloud } from 'lucide-react';

export default function FileDropzone({ accept, isDragging, onDragChange, onFiles }) {
  const inputRef = useRef(null);
  return <div className={`drop-zone ${isDragging ? 'is-dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); onDragChange(true); }} onDragLeave={() => onDragChange(false)} onDrop={(event) => { event.preventDefault(); onDragChange(false); onFiles(event.dataTransfer.files); }}><UploadCloud size={20} /><span>Drop files here or <button type="button" onClick={() => inputRef.current?.click()}>browse</button></span><small>Up to 10 files · 25 MB each · 100 MB total</small><input ref={inputRef} className="visually-hidden" type="file" multiple accept={accept} onChange={(event) => { onFiles(event.target.files); event.target.value = ''; }} /></div>;
}
