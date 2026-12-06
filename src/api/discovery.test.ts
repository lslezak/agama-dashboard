import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSettingsStore } from "../store/settings";
import {
  AUTO_ENABLE_TIMEOUT_MS,
  DETECT_INTERVAL_MS,
  DiscoveryClient,
  HELLO_TIMEOUT_MS,
  SILENCE_TIMEOUT_MS,
  type DiscoveryTransport,
} from "./discovery";

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  message(value: unknown) {
    this.onmessage?.({ data: typeof value === "string" ? value : JSON.stringify(value) });
  }
  drop() {
    this.onclose?.();
  }
}

const INFO = {
  service: "agama-discovery-server",
  version: "1.0.0",
  apiVersion: 1,
  source: "mdns",
  mdnsReady: true,
};

const instance = (hostname: string, extra: Record<string, unknown> = {}) => ({
  id: `agama installer (https://${hostname}.local)._https._tcp.local`,
  name: `Agama Installer (https://${hostname}.local)`,
  host: `${hostname}.local`,
  hostname,
  port: 433,
  url: `https://${hostname}.local`,
  addresses: [{ address: "192.168.1.120", family: "IPv4", scope: "private" }],
  txt: {},
  state: "active",
  ...extra,
});

/** What `GET /api/v1/info` does: answer, fail (also with no-cors), or fail only with CORS. */
let server: "running" | "down" | "noCors" | { status: number; body: unknown };
let sockets: FakeSocket[];
let fetches: { url: string; mode: RequestMode | undefined }[];
let settings: ReturnType<typeof createSettingsStore>;
let client: DiscoveryClient;
let stop: (() => void) | undefined;

const transport: DiscoveryTransport = {
  fetch: (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetches.push({ url, mode: init?.mode });
    if (server === "down") return Promise.reject(new TypeError("Failed to fetch"));
    if (server === "noCors") {
      return init?.mode === "no-cors"
        ? Promise.resolve(new Response(null))
        : Promise.reject(new TypeError("Failed to fetch"));
    }
    const { status, body } = server === "running" ? { status: 200, body: INFO } : server;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  },
  createSocket: (url) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket as unknown as WebSocket;
  },
};

function start(options: { transport?: DiscoveryTransport | null } = {}) {
  client = new DiscoveryClient({
    settings,
    transport: options.transport === undefined ? transport : options.transport,
    document,
  });
  stop = client.start();
}

const state = () => client.store.getState();
const lastSocket = () => {
  const socket = sockets[sockets.length - 1];
  if (!socket) throw new Error("no socket");
  return socket;
};
/** Lets the pending fetch promises settle */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  server = "running";
  sockets = [];
  fetches = [];
  settings = createSettingsStore();
  settings.getState().update({ discovery: true, discoveryChosen: true });
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

describe("DiscoveryClient (§7.9)", () => {
  it("stays off without a transport or when switched off", async () => {
    start({ transport: null });
    await settle();
    expect(state().status).toBe("off");
    stop?.();

    settings.getState().update({ discovery: false });
    start();
    await settle();
    expect(state().status).toBe("off");
    expect(fetches).toEqual([]);
  });

  it("detects the server, follows its events and starts scans", async () => {
    start();
    expect(state().status).toBe("connecting");
    await settle();
    expect(fetches).toEqual([{ url: "http://localhost:9580/api/v1/info", mode: undefined }]);
    const socket = lastSocket();
    expect(socket.url).toBe("ws://localhost:9580/api/v1/events");
    expect(state().status).toBe("connecting");

    socket.message({
      type: "hello",
      apiVersion: 1,
      version: "1.0.1",
      source: "mdns",
      mdnsReady: true,
      instances: [instance("agama-3"), instance("agama"), { invalid: true }],
      scanning: false,
    });
    expect(state()).toMatchObject({ status: "connected", version: "1.0.1", source: "mdns" });
    expect(state().instances.map((i) => i.hostname)).toEqual(["agama", "agama-3"]);

    socket.message({ type: "instanceFound", seq: 1, instance: instance("agama-2") });
    socket.message({
      type: "instanceUpdated",
      seq: 2,
      instance: instance("agama-3", { state: "stale" }),
    });
    socket.message({ type: "instanceLost", seq: 3, id: instance("agama").id, reason: "goodbye" });
    expect(state().instances.map((i) => [i.hostname, i.state])).toEqual([
      ["agama-2", "active"],
      ["agama-3", "stale"],
    ]);

    client.scan();
    expect(socket.sent).toEqual(['{"type":"scan"}']);
    expect(state().scanning).toBe(true);
    socket.message({ type: "scanStarted", seq: 4, durationMs: 3000, requestedBy: "this" });
    socket.message({ type: "scanFinished", seq: 5, finishedAt: "x", count: 2 });
    expect(state().scanning).toBe(false);

    socket.message({ type: "mdnsState", seq: 6, mdnsReady: false, problem: "Port 5353 is busy" });
    expect(state()).toMatchObject({ mdnsReady: false, problem: "Port 5353 is busy" });
    socket.message({ type: "mdnsState", seq: 7, mdnsReady: true, problem: null });
    expect(state()).toMatchObject({ mdnsReady: true, problem: undefined });

    // Ignored: keepalives, unknown types, invalid JSON, errors (logged)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    socket.message({ type: "keepalive", seq: 8, time: "x" });
    socket.message({ type: "somethingNew", seq: 9 });
    socket.message("{not json");
    socket.message({ type: "error", seq: 10, detail: "Unknown message type" });
    socket.message({ type: "instanceFound", seq: 11, instance: { bad: 1 } });
    expect(state().instances).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("takes the whole instance list answer as the hello snapshot", async () => {
    start();
    await settle();
    lastSocket().message({
      type: "hello",
      instances: { instances: [instance("agama")], scanning: true, lastScan: null },
    });
    expect(state()).toMatchObject({ status: "connected", version: "1.0.0", scanning: true });
    expect(state().instances).toHaveLength(1);
  });

  it("looks for a server that is not running every 30 s, and at once on request", async () => {
    server = "down";
    start();
    await settle();
    expect(state().status).toBe("notRunning");
    // The CORS request, then the opaque one that tells a missing server from a refused origin
    expect(fetches.map((f) => f.mode)).toEqual([undefined, "no-cors"]);

    await vi.advanceTimersByTimeAsync(DETECT_INTERVAL_MS - 100);
    expect(fetches).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(fetches).toHaveLength(4);

    server = "running";
    client.retryNow();
    await settle();
    expect(sockets).toHaveLength(1);
    lastSocket().message({ type: "hello", instances: [] });
    expect(state().status).toBe("connected");
    client.retryNow(); // nothing to do when connected
    await settle();
    expect(fetches).toHaveLength(5);
  });

  it("looks again when the dashboard tab becomes visible", async () => {
    server = "down";
    start();
    await settle();
    server = "running";
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(sockets).toHaveLength(1);
  });

  it("tells a server that refuses this origin from one that is not running", async () => {
    server = "noCors";
    start();
    await settle();
    expect(state().status).toBe("originNotAllowed");
  });

  it.each([
    [
      { status: 200, body: { service: "other" } },
      "Another program answers at http://localhost:9580",
    ],
    [{ status: 404, body: "Not Found" }, "Another program answers"],
    [{ status: 200, body: "[]" }, "Another program answers"],
    [{ status: 200, body: { ...INFO, apiVersion: 2 } }, "does not offer the API"],
  ])("reports an incompatible server: %j", async (answer, problem) => {
    server = answer;
    start();
    await settle();
    expect(state().status).toBe("incompatible");
    expect(state().problem).toContain(problem);
    expect(sockets).toHaveLength(0);
  });

  it("reconnects with backoff when the connection is lost or goes silent", async () => {
    start();
    await settle();
    lastSocket().message({ type: "hello", instances: [instance("agama")] });

    // The server stops: 1 s, then 2 s
    server = "down";
    lastSocket().drop();
    expect(state()).toMatchObject({ status: "connecting", instances: [] });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(state().status).toBe("notRunning");
    expect(fetches).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetches).toHaveLength(3);
    server = "running";
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);
    lastSocket().message({ type: "hello", instances: [] });
    expect(state().status).toBe("connected");

    // No message for 60 s: a dead connection
    await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS - 1);
    expect(lastSocket().closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(lastSocket().closed).toBe(true);
    expect(state().status).toBe("connecting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets).toHaveLength(3);

    // No hello within 5 s
    await vi.advanceTimersByTimeAsync(HELLO_TIMEOUT_MS);
    expect(lastSocket().closed).toBe(true);
    expect(state().status).toBe("connecting");
  });

  it("reconnects when the settings change, and stops", async () => {
    start();
    await settle();
    const first = lastSocket();
    first.message({ type: "hello", instances: [instance("agama")] });

    settings.getState().update({ discoveryAddress: "http://127.0.0.1:9600" });
    expect(first.closed).toBe(true);
    expect(state()).toMatchObject({ status: "connecting", address: "http://127.0.0.1:9600" });
    await settle();
    expect(lastSocket().url).toBe("ws://127.0.0.1:9600/api/v1/events");
    // Late messages of the old connection are ignored
    first.message({ type: "hello", instances: [instance("old")] });
    expect(state().status).toBe("connecting");

    settings.getState().update({ discovery: false });
    expect(state().status).toBe("off");
    expect(lastSocket().closed).toBe(true);

    settings.getState().update({ discovery: true });
    await settle();
    lastSocket().message({ type: "hello", instances: [] });
    stop?.();
    stop = undefined;
    expect(state().status).toBe("off");
    expect(lastSocket().closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not scan without a connection", async () => {
    server = "down";
    start();
    await settle();
    client.scan();
    expect(state().scanning).toBe(false);
  });
});

describe("DiscoveryClient switching discovery on by itself (§7.9.1)", () => {
  /** Answers like `transport`, but only after `delay` ms, unless the request is aborted first */
  const slow = (delay: number): DiscoveryTransport => ({
    ...transport,
    fetch: (input, init) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(transport.fetch(input, init)), delay);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        });
      }),
  });

  beforeEach(() => {
    settings = createSettingsStore();
  });

  it("is off by default and switches on when a discovery server answers", async () => {
    expect(settings.getState().settings).toMatchObject({
      discovery: false,
      discoveryChosen: false,
    });
    start();
    expect(state().status).toBe("off");
    await settle();
    expect(settings.getState().settings).toMatchObject({ discovery: true, discoveryChosen: false });
    expect(fetches[0]).toEqual({ url: "http://localhost:9580/api/v1/info", mode: undefined });
    await settle();
    expect(lastSocket().url).toBe("ws://localhost:9580/api/v1/events");
  });

  it.each([
    ["down", "down" as const],
    ["refuses this origin", "noCors" as const],
    ["is another program", { status: 200, body: { service: "other" } }],
  ])("stays off when the server %s, without looking again", async (_name, answer) => {
    server = answer;
    start();
    await settle();
    await vi.advanceTimersByTimeAsync(DETECT_INTERVAL_MS * 2);
    expect(settings.getState().settings.discovery).toBe(false);
    expect(state().status).toBe("off");
    // Only the one request: no opaque one, no retries
    expect(fetches).toEqual([{ url: "http://localhost:9580/api/v1/info", mode: undefined }]);
  });

  it("stays off when the server answers later than 3 s", async () => {
    start({ transport: slow(AUTO_ENABLE_TIMEOUT_MS + 1_000) });
    await vi.advanceTimersByTimeAsync(AUTO_ENABLE_TIMEOUT_MS + 2_000);
    expect(settings.getState().settings.discovery).toBe(false);
  });

  it("switches on when the server answers within 3 s", async () => {
    start({ transport: slow(AUTO_ENABLE_TIMEOUT_MS - 500) });
    await vi.advanceTimersByTimeAsync(AUTO_ENABLE_TIMEOUT_MS - 1_000);
    expect(settings.getState().settings.discovery).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settings.getState().settings.discovery).toBe(true);
  });

  it("leaves the user's choice alone, also one made while it looks", async () => {
    settings.getState().update({ discoveryChosen: true });
    start();
    await settle();
    expect(fetches).toEqual([]);
    expect(settings.getState().settings.discovery).toBe(false);
    stop?.();

    settings = createSettingsStore();
    start({ transport: slow(1_000) });
    settings.getState().update({ discovery: false, discoveryChosen: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settings.getState().settings.discovery).toBe(false);
  });

  it("does nothing after it was stopped", async () => {
    start({ transport: slow(1_000) });
    stop?.();
    stop = undefined;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settings.getState().settings.discovery).toBe(false);
  });
});
