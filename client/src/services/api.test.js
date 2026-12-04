import { describe, expect, it } from 'vitest';
import { normalizeApiBaseUrl } from './api.js';

describe('normalizeApiBaseUrl', () => {
  it('adds the API route to a service origin', () => {
    expect(normalizeApiBaseUrl('https://dropshare-api.onrender.com')).toBe('https://dropshare-api.onrender.com/api');
  });

  it('preserves an API route and removes trailing slashes', () => {
    expect(normalizeApiBaseUrl('https://api.example.com/api/')).toBe('https://api.example.com/api');
  });
});
