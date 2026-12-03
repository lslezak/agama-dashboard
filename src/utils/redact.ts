/**
 * Removes secrets from anything that is about to be logged or displayed (SPECIFICATION.md §9.2,
 * §9.3).
 *
 * * Object keys named `password`, `token`, `authorization` or `secret` (case-insensitive) get their
 *   value replaced by {@link REDACTED}, at any depth.
 * * In strings, the `token` query parameter of URLs (`/login?token=…`, `/api/ws?token=…`) and
 *   `Bearer <jwt>` credentials are replaced.
 *
 * The input is never modified; a redacted copy is returned. Cycles are cut.
 */
export const REDACTED = "[redacted]";

const SECRET_KEYS = new Set(["password", "token", "authorization", "secret"]);

export function redactString(text: string): string {
  return text
    .replace(/([?&]token=)[^&#\s"']*/gi, `$1${REDACTED}`)
    .replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/g, `$1${REDACTED}`);
}

export function redact<T>(value: T): T {
  return redactValue(value, new WeakSet()) as T;
}

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => redactValue(item, seen));
  if (value instanceof Error) {
    const copy = new Error(redactString(value.message));
    copy.name = value.name;
    return copy;
  }
  if (value instanceof URL) return redactString(value.toString());
  if (value instanceof Headers) {
    const copy: Record<string, string> = {};
    value.forEach((headerValue, key) => {
      copy[key] = SECRET_KEYS.has(key.toLowerCase()) ? REDACTED : redactString(headerValue);
    });
    return copy;
  }

  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = SECRET_KEYS.has(key.toLowerCase()) ? REDACTED : redactValue(item, seen);
  }
  return copy;
}
