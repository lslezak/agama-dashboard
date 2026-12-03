/**
 * The credential vault (SPECIFICATION.md §6, §7.3.2, §9.2): known passwords and which one worked
 * last per instance. **Memory only**: this store has no persistence, and nothing here may ever be
 * logged, rendered or written to any storage.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface KnownPassword {
  id: string;
  /** e.g. "Lab default #1" */
  label: string;
  secret: string;
}

export interface CredentialsState {
  knownPasswords: KnownPassword[];
  /** instanceId → KnownPassword.id that worked last */
  hints: Map<string, string>;
  /** Incremented whenever the list changes, so failed auto-logins are retried (§7.3.2). */
  version: number;
  add: (label: string, secret: string) => KnownPassword;
  /** Adds a password unless an identical one is known; returns its entry. */
  remember: (secret: string, label: string) => KnownPassword;
  relabel: (id: string, label: string) => void;
  move: (id: string, offset: -1 | 1) => void;
  remove: (id: string) => void;
  setHint: (instanceId: string, passwordId: string) => void;
  clearHint: (instanceId: string) => void;
}

export function createCredentialsStore(newId: () => string = () => crypto.randomUUID()) {
  return createStore<CredentialsState>()((set, get) => ({
    knownPasswords: [],
    hints: new Map(),
    version: 0,

    add: (label, secret) => {
      const entry: KnownPassword = { id: newId(), label: label.trim() || "Password", secret };
      set((s) => ({ knownPasswords: [...s.knownPasswords, entry], version: s.version + 1 }));
      return entry;
    },

    remember: (secret, label) =>
      get().knownPasswords.find((p) => p.secret === secret) ?? get().add(label, secret),

    relabel: (id, label) =>
      set((s) => ({
        knownPasswords: s.knownPasswords.map((p) =>
          p.id === id ? { ...p, label: label.trim() || p.label } : p,
        ),
      })),

    move: (id, offset) =>
      set((s) => {
        const index = s.knownPasswords.findIndex((p) => p.id === id);
        const target = index + offset;
        if (index < 0 || target < 0 || target >= s.knownPasswords.length) return s;
        const list = [...s.knownPasswords];
        const [entry] = list.splice(index, 1);
        if (entry) list.splice(target, 0, entry);
        return { knownPasswords: list, version: s.version + 1 };
      }),

    remove: (id) =>
      set((s) => {
        const hints = new Map([...s.hints].filter(([, passwordId]) => passwordId !== id));
        return {
          knownPasswords: s.knownPasswords.filter((p) => p.id !== id),
          hints,
          version: s.version + 1,
        };
      }),

    setHint: (instanceId, passwordId) =>
      set((s) => ({ hints: new Map(s.hints).set(instanceId, passwordId) })),

    clearHint: (instanceId) =>
      set((s) => {
        if (!s.hints.has(instanceId)) return s;
        const hints = new Map(s.hints);
        hints.delete(instanceId);
        return { hints };
      }),
  }));
}

export type CredentialsStore = StoreApi<CredentialsState>;
