import React from 'react';
import { ArrowDownToLine, FileArchive, FileImage, FileText } from 'lucide-react';

function formatBytes(bytes) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }
export default function FileCard({ file, previewUrl, previewFailed, onPreviewError, downloading, onDownload }) {
  const Icon = file.isImage ? FileImage : file.mimeType === 'application/zip' ? FileArchive : FileText;
  return <article className="shared-file">{file.isImage && previewUrl && !previewFailed ? <img className="shared-image-preview" src={previewUrl} alt={file.originalName} loading="lazy" onError={onPreviewError} /> : <span className="file-icon"><Icon size={20} /></span>}<span className="file-details"><strong>{file.originalName}</strong><small>{formatBytes(file.size)} · {file.mimeType}</small></span><button className="quiet-button" type="button" disabled={downloading} onClick={onDownload}>{downloading ? 'Preparing…' : <><ArrowDownToLine size={14} /> Download</>}</button></article>;
}
