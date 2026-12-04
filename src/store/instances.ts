/** The instance registry (SPECIFICATION.md §6, §7.1), persisted in localStorage. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { hostKind, hostOf } from "../model/addresses";
import {
  createInstance,
  isInstance,
  type Instance,
  type InstanceAddress,
  type LastKnown,
} from "../model/instance";
import { logger } from "../utils/logger";
import { readStored, storageKey } from "./persistence";

export const INSTANCES_KEY = storageKey("instances");

export interface InstancesState {
  instances: Instance[];
  /**
   * Adds an instance for an already normalised and checked URL, or for the addresses of a
   * discovered instance, the preferred one first (§7.9), optionally with a label.
   */
  add: (urls: string | readonly [string, ...string[]], label?: string) => Instance;
  /** Sets or clears (empty or undefined) the user-defined label. */
  rename: (id: string, label: string | undefined) => void;
  remove: (ids: readonly string[]) => void;
  /** Replaces the address the user entered and makes the new one active (§7.1.5). */
  changeAddress: (id: string, url: string) => void;
  /** Records probe results for one address of an instance. */
  updateAddress: (id: string, url: string, patch: Partial<Omit<InstanceAddress, "url">>) => void;
  /** Replaces the known addresses, e.g. after reading the system information (§7.2.4). */
  setAddresses: (id: string, addresses: InstanceAddress[]) => void;
  setActiveAddress: (id: string, url: string) => void;
  setLastKnown: (id: string, lastKnown: LastKnown) => void;
}

/** Valid persisted instances; invalid entries are dropped with a warning. */
export function loadInstances(stored: unknown): Instance[] {
  if (!Array.isArray(stored)) return [];
  const valid = stored.filter(isInstance);
  if (valid.length !== stored.length) {
    logger.warn(`Dropped ${stored.length - valid.length} invalid stored instance(s)`);
  }
  return valid;
}

export interface InstancesStoreOptions {
  storage?: Storage;
  newId?: () => string;
  now?: () => Date;
}

export function createInstancesStore(
  options: InstancesStoreOptions = {},
): StoreApi<InstancesState> {
  const { storage, newId = () => crypto.randomUUID(), now = () => new Date() } = options;
  const initial = storage ? loadInstances(readStored(storage, INSTANCES_KEY)) : [];

  const update = (
    set: StoreApi<InstancesState>["setState"],
    id: string,
    change: (instance: Instance) => Instance,
  ) =>
    set((state) => ({
      instances: state.instances.map((instance) =>
        instance.id === id ? change(instance) : instance,
      ),
    }));

  return createStore<InstancesState>()((set) => ({
    instances: initial,

    add: (urls, label) => {
      const instance = createInstance(urls, newId(), now());
      const trimmed = label?.trim();
      if (trimmed) instance.label = trimmed;
      set((state) => ({ instances: [...state.instances, instance] }));
      return instance;
    },

    rename: (id, label) =>
      update(set, id, (instance) => {
        const renamed = { ...instance };
        delete renamed.label;
        const trimmed = label?.trim();
        return trimmed ? { ...renamed, label: trimmed } : renamed;
      }),

    remove: (ids) =>
      set((state) => ({ instances: state.instances.filter((i) => !ids.includes(i.id)) })),

    changeAddress: (id, url) =>
      update(set, id, (instance) => {
        const replaced = instance.addresses.find(
          (a) => a.url === instance.addedUrl && a.source === "user",
        );
        const others = instance.addresses.filter((a) => a !== replaced && a.url !== url);
        const address: InstanceAddress = { url, kind: hostKind(hostOf(url)), source: "user" };
        return { ...instance, addedUrl: url, activeAddress: url, addresses: [address, ...others] };
      }),

    setAddresses: (id, addresses) => update(set, id, (instance) => ({ ...instance, addresses })),

    setActiveAddress: (id, url) =>
      update(set, id, (instance) =>
        instance.activeAddress === url ? instance : { ...instance, activeAddress: url },
      ),

    setLastKnown: (id, lastKnown) => update(set, id, (instance) => ({ ...instance, lastKnown })),

    updateAddress: (id, url, patch) =>
      update(set, id, (instance) => ({
        ...instance,
        addresses: instance.addresses.map((a) => (a.url === url ? { ...a, ...patch } : a)),
      })),
  }));
}
