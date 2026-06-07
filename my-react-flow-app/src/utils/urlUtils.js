/**
 * URL normalization/validation for external wiki links (Phase 5, design §7.2).
 *
 * Validation is intentionally permissive per the design: accept anything that
 * looks like a URL and only auto-prefix bare domains with `https://`. We do not
 * verify reachability.
 */

const ALLOWED_SCHEME_RE = /^(https?:|mailto:|tel:)/i;
// A bare domain like `example.com`, `sub.example.co.uk`, optionally with a
// path/query (`example.com/foo?bar=1`). Must contain at least one dot and no
// leading scheme/whitespace.
const BARE_DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i;

/**
 * Normalize a user-entered URL string into a canonical href.
 *
 * - `http(s)://…`, `mailto:…`, `tel:…` are kept as-is (trimmed).
 * - A bare domain (`example.com`, `example.com/path`) is prefixed with `https://`.
 * - Anything else returns `null` (treated as invalid — caller should ignore).
 *
 * @param {string} rawUrl
 * @returns {string|null} normalized href, or null when the input is not URL-like.
 */
export function normalizeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return null;
  }

  const trimmed = rawUrl.trim();

  if (trimmed.length === 0) {
    return null;
  }

  if (ALLOWED_SCHEME_RE.test(trimmed)) {
    return trimmed;
  }

  if (BARE_DOMAIN_RE.test(trimmed)) {
    return `https://${trimmed}`;
  }

  return null;
}

/**
 * Whether `rawUrl` can be normalized into a usable external href.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isValidExternalUrl(rawUrl) {
  return normalizeExternalUrl(rawUrl) !== null;
}
