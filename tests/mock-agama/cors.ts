/**
 * CORS headers as sent by `agama-web-server --enable-cors <origin>` (SPECIFICATION.md §2.3).
 *
 * * A1 (default): `Access-Control-Allow-Headers: authorization,content-type,accept-language`.
 * * legacy (before A1): `Access-Control-Allow-Headers: *`.
 * * `origin === null`: booted without `inst.cors`, so no CORS headers at all.
 *
 * Like the real server, the configured origin is always sent, whatever the request's `Origin`;
 * the browser enforces the match.
 */

export const A1_ALLOWED_HEADERS = "authorization,content-type,accept-language";

const VARY = "origin, access-control-request-method, access-control-request-headers";

export interface CorsOptions {
  /** exact origin, "*", or null for none */
  origin: string | null;
  legacy: boolean;
}

export function corsHeaders(options: CorsOptions, preflight: boolean): Record<string, string> {
  if (options.origin === null) return {};
  const headers: Record<string, string> = {
    vary: VARY,
    "access-control-allow-origin": options.origin,
  };
  if (preflight) {
    headers["access-control-allow-methods"] = "*";
    headers["access-control-allow-headers"] = options.legacy ? "*" : A1_ALLOWED_HEADERS;
  }
  return headers;
}
