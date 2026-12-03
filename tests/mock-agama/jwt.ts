import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/**
 * Minimal HS256 JWT, shaped like Agama's tokens: `exp` (seconds) plus a random `client_id`
 * (SPECIFICATION.md §2.2). Each mock instance has its own secret, so a token from one instance is
 * rejected by another, as with real instances.
 */

export interface Claims {
  exp: number;
  client_id: string;
}

const base64url = (data: Buffer | string): string => Buffer.from(data).toString("base64url");

const HEADER = base64url(JSON.stringify({ typ: "JWT", alg: "HS256" }));

function sign(input: string, secret: string): string {
  return createHmac("sha256", secret).update(input).digest("base64url");
}

export function createToken(secret: string, ttlSeconds: number, nowMs = Date.now()): string {
  const claims: Claims = { exp: Math.floor(nowMs / 1000) + ttlSeconds, client_id: randomUUID() };
  const body = `${HEADER}.${base64url(JSON.stringify(claims))}`;
  return `${body}.${sign(body, secret)}`;
}

export type VerifyResult = { ok: true; claims: Claims } | { ok: false; reason: string };

export function verifyToken(token: string, secret: string, nowMs = Date.now()): VerifyResult {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "InvalidToken" };
  const [header, payload, signature] = parts as [string, string, string];

  const expected = Buffer.from(sign(`${header}.${payload}`, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "InvalidSignature" };
  }

  let claims: Claims;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Claims;
  } catch {
    return { ok: false, reason: "InvalidToken" };
  }
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= nowMs) {
    return { ok: false, reason: "ExpiredSignature" };
  }
  return { ok: true, claims };
}
