import React from 'react';
import { FileArchive, FileImage, FileText, X } from 'lucide-react';

function formatBytes(bytes) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }
export default function FileList({ files, onRemove }) {
  if (!files.length) return null;
  const total = files.reduce((sum, item) => sum + item.file.size, 0);
  return <div className="selected-files" aria-label="Selected files">{files.map(({ id, file, previewUrl }) => { const Icon = file.type.startsWith('image/') ? FileImage : file.name.toLowerCase().endsWith('.zip') ? FileArchive : FileText; return <div className="selected-file" key={id}>{previewUrl ? <img src={previewUrl} alt="" /> : <span className="file-icon"><Icon size={18} /></span>}<span className="file-details"><strong>{file.name}</strong><small>{formatBytes(file.size)}</small></span><button type="button" className="remove-link" aria-label={`Remove ${file.name}`} onClick={() => onRemove(id)}><X size={15} /></button></div>; })}<div className="file-totals"><span>{files.length}/10 files</span><span>{formatBytes(total)} / 100 MB</span></div></div>;
}
