// ============================================================================
// api.js — HTTP request helpers for the OpenClaw Marketplace API
//
// Uses Node.js built-in fetch (available since Node 18)
// ============================================================================

'use strict';

const config = require('./config.js');

/**
 * Build standard auth headers (token + device ID)
 */
function authHeaders() {
  const headers = {};
  const token = config.getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const deviceId = config.getDeviceId();
  if (deviceId) headers['X-Device-ID'] = deviceId;
  return headers;
}

/**
 * Make a GET request to the API
 * @param {string} apiPath - API path (e.g., '/api/assets')
 * @param {object} [params] - Query parameters
 * @returns {Promise<object>} Parsed JSON response
 */
async function get(apiPath, params = {}) {
  const url = new URL(apiPath, config.getApiBase());
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const res = await fetch(url.toString(), { headers: authHeaders() });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`API error ${res.status}: ${body || res.statusText}`);
  }
  return res.json();
}

/**
 * Make a POST request with JSON body
 * @param {string} apiPath
 * @param {object} body
 * @param {object} [extraHeaders]
 * @returns {Promise<{status: number, data: object}>}
 */
async function post(apiPath, body, extraHeaders = {}) {
  const url = new URL(apiPath, config.getApiBase());

  const headers = {
    'Content-Type': 'application/json',
    ...authHeaders(),
    ...extraHeaders,
  };

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/**
 * POST multipart form data (for publish with file upload)
 * Node 18+ supports FormData natively in fetch
 * @param {string} apiPath
 * @param {FormData} formData
 * @param {object} [extraHeaders]
 * @returns {Promise<{status: number, data: object}>}
 */
async function postMultipart(apiPath, formData, extraHeaders = {}) {
  const url = new URL(apiPath, config.getApiBase());

  const headers = {
    ...authHeaders(),
    ...extraHeaders,
  };

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/**
 * Download a file (returns Buffer or null if 404)
 * @param {string} apiPath
 * @returns {Promise<Buffer|null>}
 */
async function download(apiPath) {
  const url = new URL(apiPath, config.getApiBase());

  const res = await fetch(url.toString(), { headers: authHeaders() });
  if (!res.ok) return null;
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Search assets
 * @param {string} query
 * @param {object} [opts] - { type, limit }
 * @returns {Promise<object>}
 */
async function searchAssets(query, opts = {}) {
  const params = { q: query, limit: opts.limit || 20 };
  if (opts.type) params.type = opts.type;
  return get('/api/assets', params);
}

/**
 * Find an asset by type and slug (with optional author filter)
 * @param {string} type
 * @param {string} slug
 * @param {string} [authorFilter]
 * @returns {Promise<object|null>}
 */
async function findAsset(type, slug, authorFilter) {
  const result = await get('/api/assets', { q: slug, limit: 50 });
  const assets = result?.data?.assets || [];

  // Exact match on type + name
  let matches = assets.filter(a => a.type === type && a.name === slug);
  if (authorFilter) {
    const authorMatches = matches.filter(a => (a.author?.id || '') === authorFilter);
    if (authorMatches.length > 0) matches = authorMatches;
  }

  // Fallback: partial match
  if (matches.length === 0) {
    matches = assets.filter(a => a.type === type && a.name.includes(slug));
    if (authorFilter) {
      const authorMatches = matches.filter(a => (a.author?.id || '') === authorFilter);
      if (authorMatches.length > 0) matches = authorMatches;
    }
  }

  if (matches.length === 0) return null;

  // Prefer the one with an author ID
  matches.sort((a, b) => (b.author?.id || '').localeCompare(a.author?.id || ''));
  return matches[0];
}

/**
 * Make a DELETE request to the API
 * @param {string} apiPath
 * @param {object} [body] - Optional JSON body
 * @returns {Promise<{status: number, data: object}>}
 */
async function del(apiPath, body) {
  const url = new URL(apiPath, config.getApiBase());

  const opts = {
    method: 'DELETE',
    headers: { ...authHeaders() },
  };
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }

  const res = await fetch(url.toString(), opts);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/**
 * Resolve an asset reference to a full asset object.
 * Accepts:
 *   - Direct ID: "tr-fc617094de29f938"
 *   - type/@author/slug: "trigger/@xiaoyue/pdf-watcher"
 * @param {string} ref
 * @returns {Promise<object>} asset object with at least { id, name, ... }
 */
async function resolveAssetRef(ref) {
  // Direct ID pattern: known prefix + dash + hex (sk-/pl-/tr-/ch-/ex-)
  if (/^(sk|pl|tr|ch|ex)-[0-9a-f]+$/.test(ref)) {
    // Fetch by ID directly
    const result = await get(`/api/assets/${ref}`);
    // API may return { data: { asset } } or the asset directly
    return result?.data?.asset || result?.data || result;
  }

  // type/@author/slug format
  const parts = ref.split('/');
  if (parts.length < 2) {
    throw new Error(`Invalid asset reference: ${ref}. Use <id> or <type>/@<author>/<slug>`);
  }

  const type = parts[0];
  let slug, authorFilter = '';

  if (parts.length >= 3 && parts[1].startsWith('@')) {
    authorFilter = parts[1].slice(1);
    slug = parts.slice(2).join('/');
  } else {
    slug = parts.slice(1).join('/');
  }

  const asset = await findAsset(type, slug, authorFilter);
  if (!asset) {
    throw new Error(`Asset not found: ${ref}`);
  }
  return asset;
}

module.exports = {
  get,
  post,
  del,
  postMultipart,
  download,
  searchAssets,
  findAsset,
  resolveAssetRef,
};
