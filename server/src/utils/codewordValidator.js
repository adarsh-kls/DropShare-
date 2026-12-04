const reservedCodewords = new Set(['ADMIN', 'API', 'LOGIN']);

export function normalizeCodeword(value) {
  if (typeof value !== 'string') {
    const error = new Error('Enter a codeword between 4 and 32 characters.');
    error.statusCode = 400;
    throw error;
  }

  const codeword = value.trim().toUpperCase();
  if (codeword.length < 4 || codeword.length > 32 || !/^[A-Z0-9_-]+$/.test(codeword)) {
    const error = new Error('Codewords must be 4 to 32 characters and use only letters, numbers, underscores, or hyphens.');
    error.statusCode = 400;
    throw error;
  }
  if (reservedCodewords.has(codeword)) {
    const error = new Error('That codeword is reserved. Please choose another.');
    error.statusCode = 400;
    throw error;
  }
  return codeword;
}
