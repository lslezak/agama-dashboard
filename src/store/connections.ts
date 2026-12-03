/** Runtime connection state per instance (SPECIFICATION.md §6). Never persisted. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { FinishAction } from "../api/types";
import type { ConnectionState } from "../model/instance";

export interface Connection {
  state: ConnectionState;
  /** A probe is running in the background while the last result stays visible. */
  checking: boolean;
  /** When the last probe finished (ms since the epoch) */
  checkedAt?: number;
  /** An IP address that answers but whose certificate is not trusted yet (§7.2.4) */
  ipHint?: string | undefined;
  /** A finish action was sent (§7.7.2): `stopped` is shown as "Rebooted", "Powered off", … */
  finishAction?: FinishAction | undefined;
}

export interface ConnectionsState {
  connections: Record<string, Connection>;
  set: (id: string, patch: Partial<Connection>) => void;
  forget: (ids: readonly string[]) => void;
}

export const UNKNOWN_CONNECTION: Connection = { state: "unknown", checking: false };

export function createConnectionsStore(): StoreApi<ConnectionsState> {
  return createStore<ConnectionsState>()((set) => ({
    connections: {},
    set: (id, patch) =>
      set((s) => ({
        connections: {
          ...s.connections,
          [id]: { ...(s.connections[id] ?? UNKNOWN_CONNECTION), ...patch },
        },
      })),
    forget: (ids) =>
      set((s) => {
        const connections = { ...s.connections };
        for (const id of ids) delete connections[id];
        return { connections };
      }),
  }));
}
