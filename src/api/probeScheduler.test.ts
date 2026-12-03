import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionState, Instance } from "../model/instance";
import { createConnectionsStore } from "../store/connections";
import { createInstancesStore } from "../store/instances";
import type { ProbeResult } from "./probe";
import { ProbeScheduler } from "./probeScheduler";

/** A probe whose results the test resolves by hand. */
function controlledProbe() {
  const pending: { instance: Instance; resolve: (result: ProbeResult) => void }[] = [];
  const probe = vi.fn(
    (instance: Instance) =>
      new Promise<ProbeResult>((resolve) => pending.push({ instance, resolve })),
  );
  return { probe, pending };
}

function setup(probe: (instance: Instance) => Promise<ProbeResult>, concurrency = 6) {
  let n = 0;
  const instances = createInstancesStore({ newId: () => `id-${++n}` });
  const connections = createConnectionsStore();
  const scheduler = new ProbeScheduler({
    instances,
    connections,
    probe,
    concurrency,
    document,
    now: () => Date.now(),
  });
  const state = (id: string) => connections.getState().connections[id]?.state;
  return { instances, connections, scheduler, state };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ProbeScheduler (§7.2.1)", () => {
  it("probes every instance on start, at most 6 at a time", async () => {
    const { probe, pending } = controlledProbe();
    const { instances, scheduler, state } = setup(probe);
    for (let i = 1; i <= 8; i++) instances.getState().add(`https://agama-${i + 1}.local`);
    scheduler.start();
    await settle();
    expect(probe).toHaveBeenCalledTimes(6);
    expect(state("id-1")).toBe("probing");

    pending[0]?.resolve({ state: "needsLogin", certTrusted: true });
    await settle();
    expect(probe).toHaveBeenCalledTimes(7);
    expect(state("id-1")).toBe("needsLogin");
    scheduler.stop();
  });

  it("probes added instances and instances whose address changed; forgets removed ones", async () => {
    const probe = vi.fn(() =>
      Promise.resolve<ProbeResult>({ state: "needsLogin", certTrusted: true }),
    );
    const { instances, connections, scheduler, state } = setup(probe);
    scheduler.start();
    const { id } = instances.getState().add("https://agama.local");
    await settle();
    expect(state(id)).toBe("needsLogin");
    expect(instances.getState().instances[0]?.addresses[0]?.certTrusted).toBe(true);

    instances.getState().changeAddress(id, "https://10.0.0.1");
    await settle();
    expect(probe).toHaveBeenCalledTimes(2);

    instances.getState().remove([id]);
    expect(connections.getState().connections[id]).toBeUndefined();
    scheduler.stop();
  });

  it("re-probes every 30 s, except connected, agamaTooOld and stopped instances", async () => {
    const results: Record<string, ConnectionState> = {
      "https://a.local": "unreachableOrUntrusted",
      "https://b.local": "agamaTooOld",
      "https://c.local": "stopped",
      "https://d.local": "connected",
      "https://e.local": "corsNotEnabled",
    };
    const probe = vi.fn((instance: Instance) =>
      Promise.resolve<ProbeResult>({ state: results[instance.activeAddress] ?? "unknown" }),
    );
    const { instances, scheduler } = setup(probe);
    for (const url of Object.keys(results)) instances.getState().add(url);
    scheduler.start();
    await settle();
    expect(probe).toHaveBeenCalledTimes(5);

    probe.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(probe.mock.calls.map(([i]) => i.activeAddress).sort()).toEqual([
      "https://a.local",
      "https://e.local",
    ]);
    scheduler.stop();
    probe.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).not.toHaveBeenCalled();
  });

  it("probes when the page becomes visible again", async () => {
    const probe = vi.fn(() => Promise.resolve<ProbeResult>({ state: "unreachableOrUntrusted" }));
    const { instances, scheduler } = setup(probe);
    instances.getState().add("https://agama.local");
    scheduler.start();
    await settle();
    probe.mockClear();
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(probe).toHaveBeenCalledTimes(1);
    scheduler.stop();
  });

  it("queues one more probe for requests during a running probe (Retry)", async () => {
    const { probe, pending } = controlledProbe();
    const { instances, scheduler, connections } = setup(probe);
    const { id } = instances.getState().add("https://agama.local");
    const first = scheduler.probe(id);
    const second = scheduler.probe(id);
    const third = scheduler.probe(id);
    expect(second).toBe(third);
    await settle();
    expect(probe).toHaveBeenCalledTimes(1);
    pending[0]?.resolve({ state: "needsLogin", certTrusted: true });
    await first;
    await settle();
    expect(probe).toHaveBeenCalledTimes(2);
    pending[1]?.resolve({ state: "corsNotEnabled", certTrusted: true });
    await second;
    expect(connections.getState().connections[id]).toMatchObject({
      state: "corsNotEnabled",
      checking: false,
    });

    // A later probe keeps the last result visible while checking.
    void scheduler.probe(id);
    await settle();
    expect(connections.getState().connections[id]).toMatchObject({
      state: "corsNotEnabled",
      checking: true,
    });
  });

  it("discards results for removed instances and for a changed address", async () => {
    const { probe, pending } = controlledProbe();
    const { instances, scheduler, state } = setup(probe);
    const a = instances.getState().add("https://a.local");
    const b = instances.getState().add("https://b.local");
    void scheduler.probe(a.id);
    void scheduler.probe(b.id);
    await settle();
    instances.getState().remove([a.id]);
    instances.getState().changeAddress(b.id, "https://c.local");
    pending[0]?.resolve({ state: "needsLogin" });
    pending[1]?.resolve({ state: "needsLogin" });
    await settle();
    expect(state(a.id)).toBeUndefined();
    expect(state(b.id)).toBe("probing");
  });

  it("treats a failing probe as unreachable", async () => {
    const { instances, scheduler, state } = setup(() => Promise.reject(new Error("bug")));
    const { id } = instances.getState().add("https://agama.local");
    await scheduler.probe(id);
    expect(state(id)).toBe("unreachableOrUntrusted");
  });

  it("refreshes lastOkAt at most every 5 minutes", async () => {
    const probe = vi.fn(() =>
      Promise.resolve<ProbeResult>({ state: "needsLogin", certTrusted: true }),
    );
    const { instances, scheduler } = setup(probe);
    const { id } = instances.getState().add("https://agama.local");
    await scheduler.probe(id);
    const first = instances.getState().instances[0]?.addresses[0]?.lastOkAt;
    expect(first).toBeDefined();
    await vi.advanceTimersByTimeAsync(60_000);
    await scheduler.probe(id);
    expect(instances.getState().instances[0]?.addresses[0]?.lastOkAt).toBe(first);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await scheduler.probe(id);
    expect(instances.getState().instances[0]?.addresses[0]?.lastOkAt).not.toBe(first);
  });

  it("watches an instance every 2 s for up to 5 minutes (§7.2.2)", async () => {
    const probe = vi.fn(() => Promise.resolve<ProbeResult>({ state: "unreachableOrUntrusted" }));
    const { instances, scheduler } = setup(probe);
    const { id } = instances.getState().add("https://agama.local");
    let done = false;
    const stop = scheduler.watch(id, () => done);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(probe).toHaveBeenCalledTimes(5);
    done = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(probe).toHaveBeenCalledTimes(5);
    stop();

    probe.mockClear();
    scheduler.watch(id, () => false);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(probe).toHaveBeenCalledTimes(149); // every 2 s until 5 min have passed
  });
});
