/**
 * Pure security decisions for the Electron shell. No `electron` import, so every
 * rule here is unit-tested; the Electron wiring only calls these.
 */

export const DEV_URL = "http://localhost:3000/";
export const PROD_URL = "app://desktop/";

/**
 * Production CSP, sent with every app:// response.
 * `script-src 'unsafe-inline'` is required: Next's static export boots from inline
 * <script> tags and nonces need a server. Isolation + sandbox are the real boundary.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Dev server only for an unpackaged app started with ELECTRON_DEV=1; a packaged app can never load localhost. */
export function getStartUrl(options: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
}): string {
  return !options.isPackaged && options.env.ELECTRON_DEV === "1" ? DEV_URL : PROD_URL;
}

/**
 * `scheme://host[:port]`. Built by hand because `URL.origin` is "null" for custom
 * schemes like app:// in Node, which would make every app:// page look identical.
 */
export function originOf(url: string): string {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

/** True only when `url` parses and has exactly `allowedOrigin`. */
export function isAllowedOrigin(url: string | null | undefined, allowedOrigin: string): boolean {
  if (!url) return false;
  try {
    return originOf(url) === allowedOrigin;
  } catch {
    return false;
  }
}
