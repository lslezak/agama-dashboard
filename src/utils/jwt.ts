/**
 * The `exp` claim of a JWT, in milliseconds since the epoch, decoded locally without checking the
 * signature (SPECIFICATION.md §7.3.2). `undefined` if the token cannot be decoded.
 */
export function jwtExpiry(token: string): number | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))) as unknown;
    const exp =
      typeof json === "object" && json !== null
        ? (json as Record<string, unknown>)["exp"]
        : undefined;
    return typeof exp === "number" ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}
