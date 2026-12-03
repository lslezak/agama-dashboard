/**
 * When the connection probe runs (SPECIFICATION.md §7.2.1): on add, on dashboard start (all
 * instances, at most 6 at a time), on manual Retry, every 30 s for non-connected instances (except
 * `agamaTooOld` and `stopped`), when the page becomes visible again, and every 2 s for up to 5 min
 * while the certificate flow is on screen (§7.2.2).
 */
import type { StoreApi } from "zustand/vanilla";
import { isPeriodicallyProbed, type ConnectionState, type Instance } from "../model/instance";
import type { ConnectionsState } from "../store/connections";
import type { InstancesState } from "../store/instances";
import { createLimiter } from "../utils/limiter";
import { logger } from "../utils/logger";
import type { ProbeResult } from "./probe";

export const PROBE_CONCURRENCY = 6;
export const PERIODIC_PROBE_MS = 30_000;
export const WATCH_INTERVAL_MS = 2_000;
export const WATCH_DURATION_MS = 5 * 60_000;
/** `lastOkAt` is refreshed at most this often, to avoid a storage write on every probe. */
const LAST_OK_RESOLUTION_MS = 5 * 60_000;

export interface ProbeSchedulerOptions {
  instances: StoreApi<InstancesState>;
  connections: StoreApi<ConnectionsState>;
  probe: (instance: Instance) => Promise<ProbeResult>;
  concurrency?: number;
  periodicMs?: number;
  /** The document whose visibility triggers probes; none in tests without a DOM. */
  document?: Document;
  now?: () => number;
}

export class ProbeScheduler {
  private readonly limit: <T>(task: () => Promise<T>) => Promise<T>;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly queued = new Map<string, Promise<void>>();
  private readonly now: () => number;
  private stopFns: (() => void)[] = [];
  private stopped = true;

  constructor(private readonly options: ProbeSchedulerOptions) {
    this.limit = createLimiter(options.concurrency ?? PROBE_CONCURRENCY);
    this.now = options.now ?? Date.now;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const { instances, connections, document } = this.options;

    for (const instance of instances.getState().instances) void this.probe(instance.id);

    this.stopFns.push(
      instances.subscribe((state, previous) => {
        const before = new Map(previous.instances.map((i) => [i.id, i]));
        for (const instance of state.instances) {
          const old = before.get(instance.id);
          // Added, or its active address changed
          if (!old || old.activeAddress !== instance.activeAddress) void this.probe(instance.id);
        }
        const ids = new Set(state.instances.map((i) => i.id));
        const removed = previous.instances.filter((i) => !ids.has(i.id)).map((i) => i.id);
        if (removed.length > 0) connections.getState().forget(removed);
      }),
    );

    const timer = setInterval(
      () => this.probeWhere(isPeriodicallyProbed),
      this.options.periodicMs ?? PERIODIC_PROBE_MS,
    );
    this.stopFns.push(() => clearInterval(timer));

    if (document) {
      const onVisibility = () => {
        if (document.visibilityState === "visible") this.probeWhere(isPeriodicallyProbed);
      };
      document.addEventListener("visibilitychange", onVisibility);
      this.stopFns.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
  }

  stop(): void {
    this.stopped = true;
    for (const stop of this.stopFns) stop();
    this.stopFns = [];
  }

  /** Probes every instance that is not connected, e.g. after the local-network permission changed. */
  probeAll(): void {
    this.probeWhere(isPeriodicallyProbed);
  }

  /**
   * Probes one instance now (manual Retry). A call while a probe of the same instance is running
   * queues one more probe after it (things may have changed meanwhile, e.g. a login); further
   * calls share that queued probe.
   */
  probe(id: string): Promise<void> {
    const queued = this.queued.get(id);
    if (queued) return queued;
    const running = this.inFlight.get(id);
    if (running) {
      const rerun = running.then(() => {
        this.queued.delete(id);
        return this.probe(id);
      });
      this.queued.set(id, rerun);
      return rerun;
    }
    const task = this.limit(() => this.run(id)).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, task);
    return task;
  }

  /**
   * Re-probes every 2 s for up to 5 min while `until` returns false, e.g. while the user accepts
   * the certificate in another tab (§7.2.2). Returns a function that stops watching.
   */
  watch(
    id: string,
    until: () => boolean,
    intervalMs = WATCH_INTERVAL_MS,
    durationMs = WATCH_DURATION_MS,
  ): () => void {
    const started = this.now();
    const timer = setInterval(() => {
      if (until() || this.now() - started >= durationMs) {
        clearInterval(timer);
        return;
      }
      void this.probe(id);
    }, intervalMs);
    return () => clearInterval(timer);
  }

  private probeWhere(predicate: (state: ConnectionState) => boolean): void {
    const { instances, connections } = this.options;
    const current = connections.getState().connections;
    for (const instance of instances.getState().instances) {
      if (predicate(current[instance.id]?.state ?? "unknown")) void this.probe(instance.id);
    }
  }

  private async run(id: string): Promise<void> {
    const { instances, connections, probe } = this.options;
    const instance = instances.getState().instances.find((i) => i.id === id);
    if (!instance) return;

    const setConnection = connections.getState().set;
    const previous = connections.getState().connections[id];
    // The first probe shows "probing"; later ones keep the last result visible while checking.
    setConnection(
      id,
      !previous || previous.state === "unknown"
        ? { state: "probing", checking: true }
        : { checking: true },
    );

    let result: ProbeResult;
    try {
      result = await probe(instance);
    } catch (error) {
      logger.error("Probe failed unexpectedly", error);
      result = { state: "unreachableOrUntrusted" };
    }

    const latest = instances.getState().instances.find((i) => i.id === id);
    if (!latest) {
      // Removed meanwhile
      connections.getState().forget([id]);
      return;
    }
    if (latest.activeAddress !== instance.activeAddress) {
      // The address changed while probing: this result is stale, and a new probe is scheduled.
      setConnection(id, { checking: false });
      return;
    }
    setConnection(id, { state: result.state, checking: false, checkedAt: this.now() });
    this.recordAddress(latest, result);
  }

  private recordAddress(instance: Instance, result: ProbeResult): void {
    if (result.certTrusted === undefined) return;
    const address = instance.addresses.find((a) => a.url === instance.activeAddress);
    if (!address) return;
    const patch: { certTrusted?: boolean; lastOkAt?: string } = {};
    if (address.certTrusted !== result.certTrusted) patch.certTrusted = result.certTrusted;
    if (result.certTrusted) {
      const last = address.lastOkAt ? Date.parse(address.lastOkAt) : 0;
      if (this.now() - last >= LAST_OK_RESOLUTION_MS) {
        patch.lastOkAt = new Date(this.now()).toISOString();
      }
    }
    if (Object.keys(patch).length > 0) {
      this.options.instances.getState().updateAddress(instance.id, address.url, patch);
    }
  }
}
