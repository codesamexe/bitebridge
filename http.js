'use strict';

const config = require('../config');

class HttpError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function sendError(res, err) {
  const status = err && err.status && Number.isInteger(err.status) ? err.status : 500;
  const message = status >= 500 ? 'An internal server error occurred.' : (err.message || 'Request failed');
  if (status >= 500) {
    console.error('[BiteBridge Error]', err);
  }
  sendJson(res, status, {
    error: message,
    ...(err && err.details ? { details: err.details } : {})
  });
}

function readBodyBuffer(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, 'Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', (e) => reject(e));
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 512 * 1024);
  if (buf.length === 0) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON body must be an object.');
    }
    return parsed;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Invalid JSON request body.');
  }
}

/**
 * Parses a single-file multipart/form-data upload cleanly without external packages.
 */
async function readMultipartImage(req) {
  const ct = req.headers['content-type'] || '';
  const match = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) {
    throw new HttpError(400, 'Expected multipart/form-data with boundary.');
  }
  const boundary = match[1] || match[2];
  const rawBuf = await readBodyBuffer(req, config.MAX_UPLOAD_BYTES + 32 * 1024);
  const boundaryBuf = Buffer.from(`--${boundary}`);
  const firstIdx = rawBuf.indexOf(boundaryBuf);
  if (firstIdx === -1) throw new HttpError(400, 'Invalid multipart payload.');

  let offset = firstIdx + boundaryBuf.length;
  while (offset < rawBuf.length) {
    if (rawBuf.slice(offset, offset + 2).toString() === '--') break;
    if (rawBuf.slice(offset, offset + 2).toString() === '\r\n') offset += 2;
    const headerEnd = rawBuf.indexOf(Buffer.from('\r\n\r\n'), offset);
    if (headerEnd === -1) break;
    const headersText = rawBuf.slice(offset, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const nextBoundary = rawBuf.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) break;
    // Strip trailing \r\n before boundary
    const bodyEnd = nextBoundary - 2;
    const content = rawBuf.slice(bodyStart, bodyEnd);

    if (/filename="([^"]*)"/i.test(headersText)) {
      const mimeMatch = headersText.match(/Content-Type:\s*([^\r\n;]+)/i);
      const mime = mimeMatch ? mimeMatch[1].trim().toLowerCase() : '';
      return { content, mime };
    }
    offset = nextBoundary + boundaryBuf.length;
  }
  throw new HttpError(400, 'No image file found in upload.');
}

function validateImageMagic(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

module.exports = {
  HttpError,
  sendJson,
  sendError,
  readJsonBody,
  readMultipartImage,
  validateImageMagic
};
