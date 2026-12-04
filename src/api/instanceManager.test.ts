import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Status } from "./types";
import { createServices, type Services } from "../services";
import { FakeAgama, fakeJwt } from "../test/fakeAgama";
import {
  COALESCE_MS,
  instanceQueryKey,
  LIVENESS_INTERVAL_MS,
  LIVENESS_TIMEOUT_MS,
  RECONNECT_DELAYS_MS,
  SESSION_CHECK_MS,
} from "./instanceManager";

const ADDRESS = "https://agama.local";
const IP = "https://192.168.1.113";

const SYSTEM = {
  hostname: { hostname: "agama" },
  network: {
    devices: [
      { name: "lo", type: "loopback", ipConfig: { addresses: ["127.0.0.1/8"] } },
      {
        name: "eth0",
        type: "ethernet",
        ipConfig: { addresses: ["192.168.1.113/24", "fe80::1/64"] },
      },
    ],
  },
};

let fake: FakeAgama;
let services: Services;
let stop: () => void;

function setup(options: { known?: string[]; autoLogin?: boolean; preferIp?: boolean } = {}) {
  fake = new FakeAgama();
  fake.add(ADDRESS, { system: structuredClone(SYSTEM) });
  services = createServices({
    discovery: null,
    storage: null,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  services.settings.getState().update({
    autoLogin: options.autoLogin ?? true,
    preferIpAddress: options.preferIp ?? false,
  });
  for (const secret of options.known ?? []) services.credentials.getState().add("Lab", secret);
  const { id } = services.instances.getState().add(ADDRESS);
  stop = services.start();
  return id;
}

const settle = () => vi.advanceTimersByTimeAsync(10);
const state = (id: string) => services.connections.getState().connections[id]?.state;
const statusOf = (id: string) =>
  services.queryClient.getQueryData<Status>(instanceQueryKey(id, "status"));
const requests = (pattern: string) =>
  fake.get(ADDRESS).requests.filter((r) => r === pattern).length;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("InstanceManager: login (§7.3)", () => {
  it("logs in automatically with a known password, then syncs over the event stream", async () => {
    const id = setup({ known: ["wrong", "agama"] });
    await settle();
    expect(state(id)).toBe("connected");
    expect(fake.openSockets(ADDRESS)).toHaveLength(1);
    expect(statusOf(id)).toEqual({ stage: "configuring", tasks: [], progresses: [] });
    expect(services.sessions.getState().sessions[id]?.token).toBeTruthy();
    const hint = services.credentials.getState().hints.get(id);
    expect(services.credentials.getState().knownPasswords.find((p) => p.id === hint)?.secret).toBe(
      "agama",
    );
    expect(services.instances.getState().instances[0]?.lastKnown?.hostname).toBe("agama");
  });

  it("needs login without known passwords; a wrong password keeps the state", async () => {
    const id = setup();
    await settle();
    expect(state(id)).toBe("needsLogin");

    await expect(services.manager.login(id, "nope", true)).resolves.toEqual({
      ok: false,
      reason: "wrongPassword",
    });
    expect(state(id)).toBe("needsLogin");
    expect(services.credentials.getState().knownPasswords).toEqual([]);

    const login = services.manager.login(id, "agama", true);
    await settle();
    await expect(login).resolves.toEqual({ ok: true });
    expect(state(id)).toBe("connected");
    expect(services.credentials.getState().knownPasswords).toHaveLength(1);
  });

  it("marks loginFailed, and retries when the known passwords change", async () => {
    const id = setup({ known: ["wrong"] });
    await settle();
    expect(state(id)).toBe("loginFailed");
    const attempts = requests("POST /api/auth");

    // The periodic probe does not try the same list again.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(requests("POST /api/auth")).toBe(attempts);

    services.credentials.getState().add("Lab", "agama");
    await settle();
    expect(state(id)).toBe("connected");
  });

  it("does not log in automatically when disabled or after a logout", async () => {
    const id = setup({ known: ["agama"], autoLogin: false });
    await settle();
    expect(state(id)).toBe("needsLogin");

    services.settings.getState().update({ autoLogin: true });
    await settle();
    expect(state(id)).toBe("connected");

    await services.manager.logout(id);
    expect(state(id)).toBe("needsLogin");
    expect(services.sessions.getState().sessions[id]).toBeUndefined();
    expect(fake.openSockets(ADDRESS)).toHaveLength(0);
    expect(requests("DELETE /api/auth")).toBe(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(state(id)).toBe("needsLogin");
  });

  it("reports agamaTooOld for a build without A1/A2, and fetches nothing", async () => {
    const id = setup({ known: ["agama"] });
    fake.get(ADDRESS).legacy = true;
    await settle();
    expect(state(id)).toBe("agamaTooOld");
    expect(requests("GET /api/status")).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests("GET /api/status")).toBe(0);
  });

  it("builds the Open UI address with the token (§7.6)", async () => {
    const id = setup();
    await settle();
    expect(services.manager.uiUrl(id)).toBe(`${ADDRESS}/`);
    await services.manager.login(id, "agama", false);
    const token = services.sessions.getState().sessions[id]?.token ?? "";
    expect(services.manager.uiUrl(id)).toBe(`${ADDRESS}/login?token=${encodeURIComponent(token)}`);
    expect(services.manager.uiUrl("unknown")).toBeUndefined();
  });
});

describe("InstanceManager: events (§7.7.3)", () => {
  it("applies status events from their payloads, at most every 250 ms", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    const [socket] = fake.openSockets(ADDRESS);
    const before = requests("GET /api/status");

    socket?.emit({ type: "StageChanged", stage: "installing" });
    socket?.emit({
      type: "ProgressChanged",
      progress: { scope: "manager", size: 3, index: 2, step: "Install software" },
    });
    socket?.emit("not json");
    expect(statusOf(id)?.stage).toBe("configuring");
    await vi.advanceTimersByTimeAsync(COALESCE_MS);
    expect(statusOf(id)).toMatchObject({ stage: "installing", progresses: [{ index: 2 }] });
    expect(requests("GET /api/status")).toBe(before);
    expect(services.instances.getState().instances[0]?.lastKnown?.status?.kind).toBe("installing");
  });

  it("coalesces invalidating events into one refetch", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    const [socket] = fake.openSockets(ADDRESS);
    fake.get(ADDRESS).issues = [{ scope: "users", description: "No root password" }];
    socket?.emit({ type: "IssuesChanged" });
    socket?.emit({ type: "IssuesChanged" });
    socket?.emit({ type: "SystemChanged" });
    socket?.emit({ type: "ConfigChanged" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS + 10);
    expect(requests("GET /api/issues")).toBe(2); // initial sync + one refetch
    expect(requests("GET /api/system")).toBe(2);
    expect(services.queryClient.getQueryData(instanceQueryKey(id, "issues"))).toHaveLength(1);
  });

  it("reconnects with back-off after a dropped socket and resyncs", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    const instance = fake.get(ADDRESS);
    instance.up = false;
    fake.openSockets(ADDRESS)[0]?.drop();
    expect(state(id)).toBe("reconnecting");

    // Changes while the socket is down
    instance.status = { stage: "finished", tasks: [], progresses: [] };
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] ?? 0);
    await settle();
    expect(state(id)).toBe("reconnecting");

    instance.up = true;
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[1] ?? 0);
    await settle();
    expect(state(id)).toBe("connected");
    expect(statusOf(id)?.stage).toBe("finished");
    expect(fake.openSockets(ADDRESS)).toHaveLength(1);
  });

  it("gives up reconnecting after the last back-off step", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    fake.get(ADDRESS).up = false;
    fake.openSockets(ADDRESS)[0]?.drop();
    const total = RECONNECT_DELAYS_MS.reduce((a, b) => a + b, 0);
    await vi.advanceTimersByTimeAsync(total - 100);
    expect(state(id)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(500);
    expect(state(id)).toBe("unreachableOrUntrusted");
  });

  it("detects a hung instance with the liveness ping", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    fake.get(ADDRESS).hang = true;
    await vi.advanceTimersByTimeAsync(LIVENESS_INTERVAL_MS + LIVENESS_TIMEOUT_MS);
    expect(state(id)).toBe("reconnecting");
    expect(fake.openSockets(ADDRESS)).toHaveLength(0);

    fake.get(ADDRESS).hang = false;
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] ?? 0);
    await settle();
    expect(state(id)).toBe("connected");
  });

  it("logs in again when a request is rejected with 401", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    const old = services.sessions.getState().sessions[id]?.token;
    fake.get(ADDRESS).validTokens.clear();
    fake.openSockets(ADDRESS)[0]?.emit({ type: "IssuesChanged" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS + 10);
    await settle();
    expect(state(id)).toBe("connected");
    expect(services.sessions.getState().sessions[id]?.token).not.toBe(old);
  });

  it("forgets everything of a removed instance", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    const [socket] = fake.openSockets(ADDRESS);
    services.instances.getState().remove([id]);
    expect(socket?.closed).toBe(true);
    expect(statusOf(id)).toBeUndefined();
    expect(services.sessions.getState().sessions[id]).toBeUndefined();
  });
});

describe("InstanceManager: installation (§7.7)", () => {
  it("installs and downloads logs through the session", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    await services.manager.install(id);
    expect(fake.get(ADDRESS).actions).toEqual([{ install: null }]);
    const logs = await services.manager.downloadLogs(id);
    expect(await logs.text()).toBe("logs");
  });

  it("shows stopped after a finish action when the installer goes away", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    await services.manager.finish(id, "reboot");
    expect(fake.get(ADDRESS).actions).toEqual([{ finish: "reboot" }]);
    expect(services.connections.getState().connections[id]?.finishAction).toBe("reboot");

    fake.get(ADDRESS).up = false;
    fake.openSockets(ADDRESS)[0]?.drop();
    await settle();
    expect(state(id)).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] ?? 0);
    expect(state(id)).toBe("stopped");
    // Not probed again (§7.2.1) ...
    const pings = requests("GET /api/ping");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(state(id)).toBe("stopped");
    expect(requests("GET /api/ping")).toBe(pings);

    // ... until Retry, which forgets the finish action.
    fake.get(ADDRESS).up = true;
    await services.manager.retry(id);
    await settle();
    expect(state(id)).toBe("connected");
    expect(services.connections.getState().connections[id]?.finishAction).toBeUndefined();
  });

  it("keeps the normal reconnect when the finish action was rejected", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    fake.get(ADDRESS).actionError = { status: 422, title: "Action rejected" };
    await expect(services.manager.finish(id, "halt")).rejects.toMatchObject({ status: 422 });
    expect(services.connections.getState().connections[id]?.finishAction).toBeUndefined();

    fake.get(ADDRESS).up = false;
    fake.openSockets(ADDRESS)[0]?.drop();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] ?? 0);
    expect(state(id)).toBe("reconnecting");
  });

  it("counts a finish request that the vanishing installer does not answer as sent", async () => {
    const id = setup({ known: ["agama"] });
    await settle();
    fake.get(ADDRESS).up = false;
    await expect(services.manager.finish(id, "poweroff")).resolves.toBeUndefined();
    expect(services.connections.getState().connections[id]?.finishAction).toBe("poweroff");
  });
});

describe("InstanceManager: sessions (§7.3.2)", () => {
  it("re-logs in silently five minutes before expiry", async () => {
    const id = setup({ known: ["agama"] });
    fake.get(ADDRESS).tokenLifetimeMs = 6 * 60_000;
    await settle();
    const first = services.sessions.getState().sessions[id]?.token;
    await vi.advanceTimersByTimeAsync(2 * SESSION_CHECK_MS + 10);
    const second = services.sessions.getState().sessions[id]?.token;
    expect(second).not.toBe(first);
    expect(state(id)).toBe("connected");
    expect(fake.openSockets(ADDRESS)).toHaveLength(1); // the socket stays
  });

  it("disconnects when the token expires without a known password", async () => {
    const id = setup();
    fake.get(ADDRESS).tokenLifetimeMs = 60_000;
    await settle();
    await services.manager.login(id, "agama", false);
    await settle();
    expect(state(id)).toBe("connected");
    await vi.advanceTimersByTimeAsync(60_000 + SESSION_CHECK_MS);
    expect(state(id)).toBe("needsLogin");
    expect(services.sessions.getState().sessions[id]).toBeUndefined();
    expect(fake.openSockets(ADDRESS)).toHaveLength(0);
  });

  it("drops a stored token the instance rejects", async () => {
    const id = setup();
    services.sessions.getState().set({
      instanceId: id,
      token: fakeJwt(Date.now() + 3_600_000),
      expiresAt: Date.now() + 3_600_000,
    });
    await services.scheduler.probe(id);
    expect(state(id)).toBe("needsLogin");
    expect(services.sessions.getState().sessions[id]).toBeUndefined();
  });
});

describe("InstanceManager: addresses (§7.2.4)", () => {
  it("adds the mDNS name and IP, and switches to the IP", async () => {
    const id = setup({ known: ["agama"], preferIp: true });
    const named = fake.get(ADDRESS);
    fake.add(IP, { validTokens: named.validTokens, status: named.status, system: named.system });
    await settle();
    await settle();

    const instance = services.instances.getState().instances[0];
    expect(instance?.addresses.map((a) => a.url)).toEqual([ADDRESS, IP]);
    expect(instance?.activeAddress).toBe(IP);
    expect(state(id)).toBe("connected");
    expect(fake.openSockets(IP)).toHaveLength(1);
    expect(fake.openSockets(ADDRESS)).toHaveLength(0);
  });

  it("keeps the name and hints at the IP when it does not answer", async () => {
    const id = setup({ known: ["agama"], preferIp: true });
    await settle();
    await settle();
    const instance = services.instances.getState().instances[0];
    expect(instance?.activeAddress).toBe(ADDRESS);
    expect(services.connections.getState().connections[id]?.ipHint).toBe(IP);
  });

  it("marks addresses that disappeared as stale", async () => {
    setup({ known: ["agama"] });
    await settle();
    const system = fake.get(ADDRESS).system as typeof SYSTEM;
    system.hostname.hostname = "agama-test";
    const eth0 = system.network.devices[1];
    if (eth0) eth0.ipConfig.addresses = ["192.168.1.200/24"];
    fake.openSockets(ADDRESS)[0]?.emit({ type: "SystemChanged" });
    await vi.advanceTimersByTimeAsync(COALESCE_MS + 10);
    const addresses = services.instances.getState().instances[0]?.addresses ?? [];
    expect(addresses.map((a) => [a.url, a.stale ?? false])).toEqual([
      [ADDRESS, false], // added by the user: never stale
      [IP, true],
      // No .local name derived from the new host name: it comes from the discovery server only.
      ["https://192.168.1.200", false],
    ]);
  });

  it("falls back to another known address when the active one fails", async () => {
    const id = setup({ known: ["agama"] });
    const named = fake.get(ADDRESS);
    fake.add(IP, { validTokens: named.validTokens, status: named.status, system: named.system });
    await settle();
    named.up = false;
    fake.openSockets(ADDRESS)[0]?.drop();
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0] ?? 0);
    await settle();
    expect(services.instances.getState().instances[0]?.activeAddress).toBe(IP);
    expect(state(id)).toBe("connected");
  });
});
