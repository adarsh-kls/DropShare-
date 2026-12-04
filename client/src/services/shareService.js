import api from './api.js';

function readableError(error) {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.response) return 'The request could not be completed. Check the details and try again.';
  return 'Could not reach DropShare. Check that the server is running and try again.';
}

export async function createShare(payload, files = [], onUploadProgress) {
  try {
    let requestBody = payload;
    let headers;
    if (files.length > 0) {
      requestBody = new FormData();
      requestBody.append('codeword', payload.codeword);
      requestBody.append('text', payload.content.text ?? '');
      requestBody.append('links', JSON.stringify(payload.content.links ?? []));
      requestBody.append('expirationHours', String(payload.expirationHours));
      if (payload.password) requestBody.append('password', payload.password);
      requestBody.append('isOneTime', String(Boolean(payload.isOneTime)));
      if (payload.maxDownloads) requestBody.append('maxDownloads', String(payload.maxDownloads));
      files.forEach(({ file }) => requestBody.append('files', file, file.name));
      headers = { 'Content-Type': 'multipart/form-data' };
    }
    const { data } = await api.post('/shares', requestBody, { headers, onUploadProgress, ...(files.length > 0 ? { timeout: 0 } : {}) });
    return data.data;
  } catch (error) {
    throw new Error(readableError(error));
  }
}

export async function uploadShareFiles(codeword, files, onUploadProgress) {
  const body = new FormData();
  files.forEach(({ file }) => body.append('files', file, file.name));
  try {
    const { data } = await api.post(`/shares/${encodeURIComponent(codeword)}/files`, body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress,
      timeout: 0,
    });
    return data.data.files;
  } catch (error) {
    throw new Error(readableError(error));
  }
}

export async function retrieveShare(codeword, accessToken) {
  try {
    const { data } = await api.get(`/shares/${encodeURIComponent(codeword)}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined });
    return data.data;
  } catch (error) {
    if (error.response?.data?.code === 'PASSWORD_REQUIRED') {
      const required = new Error('This share requires a password.');
      required.code = 'PASSWORD_REQUIRED';
      throw required;
    }
    throw new Error(readableError(error));
  }
}

export async function verifySharePassword(codeword, password) {
  try {
    const { data } = await api.post(`/shares/${encodeURIComponent(codeword)}/verify`, { password });
    return data.data;
  } catch (error) { throw new Error(readableError(error)); }
}

export async function deleteShare(codeword, deletionToken) {
  try {
    const { data } = await api.delete(`/shares/${encodeURIComponent(codeword)}`, { headers: { 'X-Deletion-Token': deletionToken } });
    return data.data;
  } catch (error) { throw new Error(readableError(error)); }
}

export async function getFileAccess(codeword, fileId, preview = false, accessToken) {
  try {
    const path = `/shares/${encodeURIComponent(codeword)}/files/${encodeURIComponent(fileId)}${preview ? '/preview' : ''}`;
    const { data } = await api.get(path, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined });
    return data.data;
  } catch (error) {
    throw new Error(readableError(error));
  }
}

export async function getFileDownloadInfo(codeword, fileId, accessToken) {
  return getFileAccess(codeword, fileId, false, accessToken);
}

export async function getImagePreviewInfo(codeword, fileId, accessToken) {
  return getFileAccess(codeword, fileId, true, accessToken);
}

export async function downloadAllFiles(codeword, accessToken) {
  try {
    const response = await api.get(`/shares/${encodeURIComponent(codeword)}/download-all`, {
      responseType: 'blob', headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
    });
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${codeword}-share.zip`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { throw new Error(readableError(error)); }
}
