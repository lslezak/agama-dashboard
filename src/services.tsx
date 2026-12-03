/**
 * The app's long-lived state and background work, created once and provided through React
 * context so tests can supply their own (SPECIFICATION.md §5.1).
 */
import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { queryLocalNetworkPermission, watchLocalNetworkPermission } from "./api/localNetwork";
import { probe as runProbe, type ProbeResult } from "./api/probe";
import { ProbeScheduler } from "./api/probeScheduler";
import type { Instance } from "./model/instance";
import {
  createConnectionsStore,
  UNKNOWN_CONNECTION,
  type Connection,
  type ConnectionsState,
} from "./store/connections";
import {
  createInstancesStore,
  INSTANCES_KEY,
  loadInstances,
  type InstancesState,
} from "./store/instances";
import { createNotificationsStore, type NotificationsState } from "./store/notifications";
import { isQuotaError, persistStore } from "./store/persistence";
import { t } from "./utils/i18n";

export interface Services {
  instances: StoreApi<InstancesState>;
  connections: StoreApi<ConnectionsState>;
  notifications: StoreApi<NotificationsState>;
  scheduler: ProbeScheduler;
  /** Starts persistence and probing; returns a function that stops them. */
  start: () => () => void;
}

export interface ServicesOptions {
  /** Where instances are persisted; `null` keeps them in memory only (tests). */
  storage?: Storage | null;
  probe?: (instance: Instance) => Promise<ProbeResult>;
  /** Window for `storage`, `pagehide` and `visibilitychange` events */
  window?: Window;
}

export function createServices(options: ServicesOptions = {}): Services {
  const storage = options.storage === undefined ? window.localStorage : options.storage;
  const win = options.window ?? window;
  const instances = createInstancesStore(storage ? { storage } : {});
  const connections = createConnectionsStore();
  const notifications = createNotificationsStore();
  const probe =
    options.probe ??
    ((instance: Instance) =>
      runProbe(instance.activeAddress, { localNetworkPermission: queryLocalNetworkPermission }));
  const scheduler = new ProbeScheduler({ instances, connections, probe, document: win.document });

  const start = () => {
    const stops: (() => void)[] = [];
    if (storage) {
      stops.push(
        persistStore(instances, {
          storage,
          key: INSTANCES_KEY,
          select: (state) => state.instances,
          load: (stored) => ({ instances: loadInstances(stored) }),
          target: win,
          onWriteError: (error) =>
            notifications.getState().notify(
              isQuotaError(error)
                ? {
                    variant: "danger",
                    title: t("Browser storage is full"),
                    detail: t("Export and delete profiles to free space."),
                  }
                : { variant: "danger", title: t("Cannot save the instance list") },
            ),
        }),
      );
    }
    scheduler.start();
    stops.push(() => scheduler.stop());
    // When the local-network permission changes (e.g. the user allows it), probe again (§4.1).
    let first = true;
    stops.push(
      watchLocalNetworkPermission(() => {
        if (first) first = false;
        else scheduler.probeAll();
      }),
    );
    return () => {
      for (const stop of stops.reverse()) stop();
    };
  };

  return { instances, connections, notifications, scheduler, start };
}

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({
  services,
  children,
}: {
  services: Services;
  children: ReactNode;
}) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error("useServices() outside of ServicesProvider");
  return services;
}

export function useInstances<T>(selector: (state: InstancesState) => T): T {
  return useStore(useServices().instances, selector);
}

export function useConnection(id: string | undefined): Connection {
  return useStore(useServices().connections, (state) =>
    id === undefined ? UNKNOWN_CONNECTION : (state.connections[id] ?? UNKNOWN_CONNECTION),
  );
}

export function useNotifications<T>(selector: (state: NotificationsState) => T): T {
  return useStore(useServices().notifications, selector);
}
