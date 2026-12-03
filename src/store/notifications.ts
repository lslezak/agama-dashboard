/** Toast notifications (SPECIFICATION.md §8.4). Texts must never contain secrets (§9.2). */
import { createStore, type StoreApi } from "zustand/vanilla";

export interface Notification {
  id: number;
  variant: "success" | "danger" | "warning" | "info";
  title: string;
  detail?: string;
}

export interface NotificationsState {
  notifications: Notification[];
  notify: (notification: Omit<Notification, "id">) => void;
  dismiss: (id: number) => void;
}

export function createNotificationsStore(): StoreApi<NotificationsState> {
  let nextId = 1;
  return createStore<NotificationsState>()((set) => ({
    notifications: [],
    notify: (notification) =>
      set((s) => ({ notifications: [...s.notifications, { ...notification, id: nextId++ }] })),
    dismiss: (id) => set((s) => ({ notifications: s.notifications.filter((n) => n.id !== id) })),
  }));
}
