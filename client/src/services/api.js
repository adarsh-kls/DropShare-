import axios from 'axios';

export function normalizeApiBaseUrl(value) {
  const baseUrl = value.replace(/\/+$/, '');
  return baseUrl.endsWith('/api') ? baseUrl : `${baseUrl}/api`;
}

const api = axios.create({
  baseURL: normalizeApiBaseUrl(import.meta.env.VITE_API_URL || 'http://localhost:5000/api'),
  timeout: 10000,
  headers: { 'Content-Type': 'application/json' },
});

export async function getHealth() {
  const { data } = await api.get('/health');
  return data;
}

export default api;
