/**
 * Sessions: one token per instance (SPECIFICATION.md §6, §9.3). Stored in sessionStorage (setting
 * "tab", the default) or localStorage ("browser"), each with its expiry. Expired tokens are dropped
 * on start. Tokens are never displayed or exported.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { logger } from "../utils/logger";
import { storageKey } from "./persistence";

export const SESSIONS_KEY = storageKey("sessions");

export interface InstanceSession {
  instanceId: string;
  token: string;
  /** From the JWT `exp`, ms since the epoch */
  expiresAt: number;
}

export interface SessionsState {
  sessions: Record<string, InstanceSession>;
  set: (session: InstanceSession) => void;
  remove: (instanceId: string) => void;
}

function isSession(value: unknown): value is InstanceSession {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s["instanceId"] === "string" &&
    typeof s["token"] === "string" &&
    typeof s["expiresAt"] === "number"
  );
}

/** Valid, unexpired sessions from stored data. */
export function loadSessions(raw: string | null, now: number): Record<string, InstanceSession> {
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!Array.isArray(parsed)) return {};
  const sessions: Record<string, InstanceSession> = {};
  for (const session of parsed) {
    if (isSession(session) && session.expiresAt > now) sessions[session.instanceId] = session;
  }
  return sessions;
}

export function createSessionsStore(
  initial: Record<string, InstanceSession> = {},
): StoreApi<SessionsState> {
  return createStore<SessionsState>()((set) => ({
    sessions: initial,
    set: (session) => set((s) => ({ sessions: { ...s.sessions, [session.instanceId]: session } })),
    remove: (instanceId) =>
      set((s) => {
        if (!(instanceId in s.sessions)) return s;
        const sessions = { ...s.sessions };
        delete sessions[instanceId];
        return { sessions };
      }),
  }));
}

export interface SessionStorageBinding {
  /** Writes the sessions again, e.g. after the "remember sessions" setting changed. */
  persistNow: () => void;
  stop: () => void;
}

/**
 * Keeps the sessions in `current()` (sessionStorage or localStorage, per the setting) and removes
 * them from every other storage in `all`. Writes immediately: sessions change rarely.
 */
export function bindSessionStorage(
  store: StoreApi<SessionsState>,
  current: () => Storage,
  all: readonly Storage[],
): SessionStorageBinding {
  const persistNow = () => {
    const target = current();
    try {
      for (const other of all) if (other !== target) other.removeItem(SESSIONS_KEY);
      target.setItem(SESSIONS_KEY, JSON.stringify(Object.values(store.getState().sessions)));
    } catch (error) {
      logger.error("Cannot save sessions", error);
    }
  };
  // Dropping expired sessions on start is itself a change to save.
  persistNow();
  const stop = store.subscribe(persistNow);
  return { persistNow, stop };
}
