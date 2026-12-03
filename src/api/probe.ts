/**
 * Connection diagnosis (SPECIFICATION.md §7.2.3). Browsers do not reveal why a request failed, so
 * a CORS request and an opaque `no-cors` request to `/api/ping` are combined to tell an untrusted
 * certificate or unreachable host apart from a missing `inst.cors`.
 */
import type { ConnectionState } from "../model/instance";
import { AgamaClient, ApiError } from "./agamaClient";
import type { LocalNetworkPermission } from "./localNetwork";

export const PROBE_TIMEOUT_MS = 5_000;
export const SOCKET_RETRY_DELAY_MS = 1_000;

export interface ProbeSession {
  token: string;
  /**
   * Opens the event stream (`wss://…/api/ws?token=`), resolving to whether it opened within the
   * timeout. When it opens, it stays open as the instance's event stream (§7.7.3).
   */
  openEventStream: () => Promise<boolean>;
}

export interface ProbeOptions {
  fetch?: typeof fetch;
  localNetworkPermission?: () => Promise<LocalNetworkPermission>;
  /** A session whose token has not expired; without one the result is at most `needsLogin`. */
  session?: ProbeSession;
  timeoutMs?: number;
  socketRetryDelayMs?: number;
}

export interface ProbeResult {
  state: ConnectionState;
  /** Whether TLS to the address works (false: untrusted, offline or not resolvable). */
  certTrusted?: boolean;
}

async function opaqueProbe(fetchImpl: typeof fetch, address: string, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetchImpl(`${address}/api/ping`, {
      mode: "no-cors",
      credentials: "omit",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs the diagnosis of §7.2.3 for one address. Never throws. */
export async function probe(address: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS;

  // 0. A denied local-network permission makes every request fail like an unreachable host.
  if ((await options.localNetworkPermission?.()) === "denied") {
    return { state: "localNetworkDenied" };
  }

  const session = options.session;
  const client = new AgamaClient(address, () => session?.token, { fetch: fetchImpl });

  // 1. CORS request
  try {
    if (!(await client.ping(timeoutMs))) return { state: "notAgama", certTrusted: true };
  } catch {
    // 2. Opaque request: resolves if TLS and the host are fine, whatever CORS says.
    return (await opaqueProbe(fetchImpl, address, timeoutMs))
      ? { state: "corsNotEnabled", certTrusted: true }
      : { state: "unreachableOrUntrusted", certTrusted: false };
  }

  // 4. Token check
  if (!session) return { state: "needsLogin", certTrusted: true };
  try {
    if (!(await client.checkAuth(timeoutMs))) return { state: "needsLogin", certTrusted: true };
  } catch (error) {
    if (error instanceof ApiError && error.kind === "network") {
      // /api/ping worked but the preflighted Bearer request did not: no A1.
      return { state: "agamaTooOld", certTrusted: true };
    }
    if (error instanceof ApiError && error.kind === "timeout") {
      return { state: "unreachableOrUntrusted", certTrusted: true };
    }
    return { state: "needsLogin", certTrusted: true };
  }

  // 5. Event stream, with one retry
  if (await session.openEventStream()) return { state: "connected", certTrusted: true };
  await sleep(options.socketRetryDelayMs ?? SOCKET_RETRY_DELAY_MS);
  if (await session.openEventStream()) return { state: "connected", certTrusted: true };
  // REST accepted the token, the WebSocket did not: no A2.
  return { state: "agamaTooOld", certTrusted: true };
}
