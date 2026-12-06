/**
 * The app's long-lived state and background work, created once and provided through React
 * context so tests can supply their own (SPECIFICATION.md §5.1).
 */
import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { QueryClient } from "@tanstack/react-query";
import { DiscoveryClient, type DiscoveryState, type DiscoveryTransport } from "./api/discovery";
import { autoAddDiscovered } from "./api/discoveryAutoAdd";
import type { WebSocketFactory } from "./api/eventStream";
import { InstanceManager } from "./api/instanceManager";
import { queryLocalNetworkPermission, watchLocalNetworkPermission } from "./api/localNetwork";
import type { ProbeResult } from "./api/probe";
import { ProbeScheduler } from "./api/probeScheduler";
import type { Instance } from "./model/instance";
import { createQueryClient } from "./queryClient";
import {
  createConnectionsStore,
  UNKNOWN_CONNECTION,
  type Connection,
  type ConnectionsState,
} from "./store/connections";
import { createCredentialsStore, type CredentialsState } from "./store/credentials";
import {
  createInstancesStore,
  INSTANCES_KEY,
  loadInstances,
  type InstancesState,
} from "./store/instances";
import { createNotificationsStore, type NotificationsState } from "./store/notifications";
import { createProfilesStore, PROFILES_KEY, type ProfilesState } from "./store/profiles";
import { loadProfiles } from "./model/profile";
import { clearStoredData, isQuotaError, persistStore } from "./store/persistence";
import {
  bindSessionStorage,
  createSessionsStore,
  loadSessions,
  SESSIONS_KEY,
  type SessionsState,
} from "./store/sessions";
import {
  createSettingsStore,
  loadSettings,
  SETTINGS_KEY,
  type SettingsState,
} from "./store/settings";
import { t } from "./utils/i18n";

export interface Services {
  instances: StoreApi<InstancesState>;
  connections: StoreApi<ConnectionsState>;
  notifications: StoreApi<NotificationsState>;
  settings: StoreApi<SettingsState>;
  profiles: StoreApi<ProfilesState>;
  sessions: StoreApi<SessionsState>;
  /** Memory only (§9.2) */
  credentials: StoreApi<CredentialsState>;
  /** Where instances, settings and profiles are persisted; `null`: memory only (tests) */
  storage: Storage | null;
  queryClient: QueryClient;
  manager: InstanceManager;
  scheduler: ProbeScheduler;
  /** The discovery server's instances (§7.9) */
  discovery: DiscoveryClient;
  /** Starts persistence and probing; returns a function that stops them. */
  start: () => () => void;
  /** "Reset dashboard" (§7.10): stops everything, clears all stored data and reloads. */
  reset: () => void;
}

export interface ServicesOptions {
  /** Where instances and settings are persisted; `null` keeps them in memory only (tests). */
  storage?: Storage | null;
  /** Where sessions live with "remember sessions: this tab"; `null`: memory only (tests). */
  sessionStorage?: Storage | null;
  /** Replaces the instance manager's probe (component tests) */
  probe?: (instance: Instance) => Promise<ProbeResult>;
  fetch?: typeof fetch;
  createSocket?: WebSocketFactory;
  queryClient?: QueryClient;
  /** Window for `storage`, `pagehide` and `visibilitychange` events */
  window?: Window;
  /**
   * How the discovery server is reached (§7.9); the browser's fetch and WebSocket by default.
   * `null`: never (tests), so a server running on the developer's machine cannot interfere.
   */
  discovery?: DiscoveryTransport | null;
}

export function createServices(options: ServicesOptions = {}): Services {
  const storage = options.storage === undefined ? window.localStorage : options.storage;
  const tabStorage =
    options.sessionStorage === undefined ? window.sessionStorage : options.sessionStorage;
  const win = options.window ?? window;
  const instances = createInstancesStore(storage ? { storage } : {});
  const connections = createConnectionsStore();
  const notifications = createNotificationsStore();
  const settings = createSettingsStore(storage ?? undefined);
  const profiles = createProfilesStore(storage ? { storage } : {});
  const credentials = createCredentialsStore();
  const queryClient = options.queryClient ?? createQueryClient();

  const sessionTarget = (): Storage | null =>
    settings.getState().settings.rememberSessions === "browser" ? storage : tabStorage;
  const initialSessions = sessionTarget()?.getItem(SESSIONS_KEY) ?? null;
  const sessions = createSessionsStore(loadSessions(initialSessions, Date.now()));

  const manager = new InstanceManager({
    instances,
    connections,
    sessions,
    credentials,
    settings,
    queryClient,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.createSocket ? { createSocket: options.createSocket } : {}),
    localNetworkPermission: queryLocalNetworkPermission,
  });
  const scheduler = new ProbeScheduler({
    instances,
    connections,
    probe: options.probe ?? ((instance) => manager.probe(instance)),
    document: win.document,
  });
  manager.attach(scheduler);
  const discovery = new DiscoveryClient({
    settings,
    transport:
      options.discovery === undefined
        ? { fetch: (...args) => fetch(...args), createSocket: (url) => new WebSocket(url) }
        : options.discovery,
    document: win.document,
  });

  const saveError = (title: string) => (error: unknown) =>
    notifications.getState().notify(
      isQuotaError(error)
        ? {
            variant: "danger",
            title: t("Browser storage is full"),
            detail: t("Export and delete profiles to free space."),
          }
        : { variant: "danger", title },
    );

  let stopRunning: (() => void) | undefined;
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
          onWriteError: saveError(t("Cannot save the instance list")),
        }),
        persistStore(settings, {
          storage,
          key: SETTINGS_KEY,
          select: (state) => state.settings,
          load: (stored) => {
            const next = loadSettings(stored);
            // Not chosen by the user: whether discovery is on is this tab's own finding (§7.9.1).
            if (!next.discoveryChosen) next.discovery = settings.getState().settings.discovery;
            return { settings: next };
          },
          target: win,
          onWriteError: saveError(t("Cannot save the settings")),
        }),
        persistStore(profiles, {
          storage,
          key: PROFILES_KEY,
          select: (state) => state.profiles,
          load: (stored) => ({ profiles: loadProfiles(stored) }),
          target: win,
          onWriteError: saveError(t("Cannot save the profiles")),
        }),
      );
    }
    const sessionStorages = [storage, tabStorage].filter((s): s is Storage => s !== null);
    const target = sessionTarget();
    if (target) {
      const binding = bindSessionStorage(
        sessions,
        () => sessionTarget() ?? target,
        sessionStorages,
      );
      stops.push(binding.stop);
      // Moving the sessions between sessionStorage and localStorage (§9.3)
      stops.push(
        settings.subscribe((state, previous) => {
          if (state.settings.rememberSessions !== previous.settings.rememberSessions) {
            binding.persistNow();
          }
        }),
      );
    }
    stops.push(manager.start());
    scheduler.start();
    stops.push(() => scheduler.stop());
    stops.push(discovery.start());
    stops.push(
      autoAddDiscovered({ discovery: discovery.store, instances, settings, notifications }),
    );
    // When the local-network permission changes (e.g. the user allows it), probe again (§4.1).
    let first = true;
    stops.push(
      watchLocalNetworkPermission(() => {
        if (first) first = false;
        else scheduler.probeAll();
      }),
    );
    const stopAll = () => {
      for (const stop of stops.reverse()) stop();
      stops.length = 0;
      if (stopRunning === stopAll) stopRunning = undefined;
    };
    stopRunning = stopAll;
    return stopAll;
  };

  const reset = () => {
    stopRunning?.();
    for (const target of [storage, tabStorage]) if (target) clearStoredData(target);
    win.location.reload();
  };

  return {
    instances,
    connections,
    notifications,
    settings,
    profiles,
    sessions,
    credentials,
    storage,
    queryClient,
    manager,
    scheduler,
    discovery,
    start,
    reset,
  };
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

export function useSettings<T>(selector: (state: SettingsState) => T): T {
  return useStore(useServices().settings, selector);
}

export function useProfiles<T>(selector: (state: ProfilesState) => T): T {
  return useStore(useServices().profiles, selector);
}

export function useCredentials<T>(selector: (state: CredentialsState) => T): T {
  return useStore(useServices().credentials, selector);
}

export function useDiscovery<T>(selector: (state: DiscoveryState) => T): T {
  return useStore(useServices().discovery.store, selector);
}

export function useSession(id: string) {
  return useStore(useServices().sessions, (state) => state.sessions[id]);
}
