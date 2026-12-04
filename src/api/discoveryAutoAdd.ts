/**
 * Adds the instances the discovery server finds to the instance list (SPECIFICATION.md §7.9.2):
 * every active one that is not registered yet, as soon as it appears, with all its addresses.
 * It is named after its mDNS host name ("agama-2"): every Agama reports the host name "agama", but
 * mDNS gives each its own name in the network.
 */
import type { StoreApi } from "zustand/vanilla";
import { discoveredUrls, unregisteredDiscovered } from "../model/discovery";
import type { InstancesState } from "../store/instances";
import type { NotificationsState } from "../store/notifications";
import type { SettingsState } from "../store/settings";
import { t } from "../utils/i18n";
import type { DiscoveryState } from "./discovery";

export interface DiscoveryAutoAddOptions {
  discovery: StoreApi<DiscoveryState>;
  instances: StoreApi<InstancesState>;
  settings: StoreApi<SettingsState>;
  notifications: StoreApi<NotificationsState>;
}

/** Starts adding; returns a function that stops. */
export function autoAddDiscovered(o: DiscoveryAutoAddOptions): () => void {
  let syncing = false;
  const sync = () => {
    if (syncing) return;
    syncing = true;
    try {
      const found = unregisteredDiscovered(
        o.discovery.getState().instances,
        o.instances.getState().instances,
      );
      const preferIp = o.settings.getState().settings.preferIpAddress;
      const added: string[] = [];
      for (const discovered of found) {
        // An earlier one of this batch may share an address with it.
        if (unregisteredDiscovered([discovered], o.instances.getState().instances).length === 0) {
          continue;
        }
        const [first, ...more] = discoveredUrls(discovered, preferIp);
        if (first === undefined) continue;
        o.instances.getState().add([first, ...more], discovered.hostname);
        added.push(discovered.hostname);
      }
      if (added.length > 0) {
        o.notifications.getState().notify({
          variant: "info",
          title:
            added.length === 1
              ? t("Added %s, found by the discovery server", added[0] ?? "")
              : t("Added %s instances found by the discovery server", added.length),
        });
      }
    } finally {
      syncing = false;
    }
  };
  // Also on changes of the list itself, e.g. when another tab removed an instance.
  const stops = [o.discovery.subscribe(sync), o.instances.subscribe(sync)];
  sync();
  return () => {
    for (const stop of stops) stop();
  };
}
