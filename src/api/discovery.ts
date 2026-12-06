/**
 * The client of the Agama discovery server (SPECIFICATION.md §7.9): it detects the server at the
 * configured loopback address, follows its event stream and keeps the list of the instances it
 * found. The server's API is described in agama-discovery-server/SPECIFICATION.md §5 and §6.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  compareDiscovered,
  parseDiscoveredInstance,
  type DiscoveredInstance,
} from "../model/discovery";
import type { SettingsState } from "../store/settings";
import { t } from "../utils/i18n";
import { logger } from "../utils/logger";
import type { WebSocketFactory } from "./eventStream";

export const DISCOVERY_SERVICE = "agama-discovery-server";
export const DISCOVERY_API_VERSION = 1;
/** How often the dashboard looks for a server that is not running (§7.9) */
export const DETECT_INTERVAL_MS = 30_000;
export const INFO_TIMEOUT_MS = 3_000;
/** Discovery switched on automatically: a discovery server must answer at start within this time */
export const AUTO_ENABLE_TIMEOUT_MS = 3_000;
/** The `hello` must arrive within this time after the socket was created */
export const HELLO_TIMEOUT_MS = 5_000;
/** The server sends a keepalive every 25 s: this long without a message means a dead connection */
export const SILENCE_TIMEOUT_MS = 60_000;
/** Reconnecting after a lost connection: 1 s, doubling up to 30 s */
export const RECONNECT_MIN_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

export type DiscoveryStatus =
  /** Switched off in the settings, or no transport (tests) */
  | "off"
  /** Looking for the server, or (re)connecting to its event stream */
  | "connecting"
  /** Nothing answers at the address */
  | "notRunning"
  /** The server answers, but not to this dashboard's origin (CORS) */
  | "originNotAllowed"
  /** Something answers that is not a compatible discovery server; `problem` says what */
  | "incompatible"
  /** The event stream is open; `instances` is up to date */
  | "connected";

export interface DiscoveryState {
  status: DiscoveryStatus;
  /** The server address used, e.g. "http://localhost:9580" */
  address: string;
  /** The server's version */
  version?: string | undefined;
  /** "mdns", or "fake" for a server started with `--fake` */
  source?: string | undefined;
  /** Whether the server can use multicast DNS */
  mdnsReady: boolean;
  /** Why mDNS does not work, or why the server is incompatible */
  problem?: string | undefined;
  /** In the server's order: by host name, then id */
  instances: DiscoveredInstance[];
  /** A scan is running */
  scanning: boolean;
}

export interface DiscoveryTransport {
  fetch: typeof fetch;
  createSocket: WebSocketFactory;
}

export interface DiscoveryClientOptions {
  settings: StoreApi<SettingsState>;
  /** `null`: the client never connects (component tests) */
  transport: DiscoveryTransport | null;
  /** For `visibilitychange`: back in the dashboard, a server that was not running is looked for */
  document?: Document;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null;
const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** "Nothing answers", "answers without CORS for this origin", or the JSON body (`{}` if none) */
type InfoResult = "unreachable" | "noCors" | Json;

export class DiscoveryClient {
  readonly store: StoreApi<DiscoveryState>;
  /** Incremented on every (re)connection: callbacks of an older one are ignored. */
  private generation = 0;
  private running = false;
  private detecting = false;
  private socket: WebSocket | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;
  /** The next reconnection delay after a lost connection; `undefined`: the detection interval */
  private backoff: number | undefined;

  constructor(private readonly o: DiscoveryClientOptions) {
    this.store = createStore<DiscoveryState>()(() => this.initialState("off"));
  }

  /** Starts looking for the server and follows the settings; returns a function that stops. */
  start(): () => void {
    this.running = true;
    const unsubscribe = this.o.settings.subscribe(({ settings: now }, { settings: before }) => {
      if (now.discovery !== before.discovery || now.discoveryAddress !== before.discoveryAddress) {
        this.restart();
      }
    });
    const doc = this.o.document;
    const onVisibility = () => {
      if (doc?.visibilityState === "visible") this.retryNow();
    };
    doc?.addEventListener("visibilitychange", onVisibility);
    this.restart();
    void this.autoEnable();
    return () => {
      this.running = false;
      unsubscribe();
      doc?.removeEventListener("visibilitychange", onVisibility);
      this.disconnect();
      this.store.setState(this.initialState("off"), true);
    };
  }

  /** Looks for the server at once, e.g. after the user started it ("Check again"). */
  retryNow(): void {
    const { status } = this.store.getState();
    if (!this.running || this.detecting || status === "off" || status === "connected") return;
    if (this.socket) return; // the event stream is opening
    this.clearRetry();
    void this.detect(this.generation);
  }

  /** Starts a scan, or joins the running one (agama-discovery-server §6.3). */
  scan(): void {
    if (this.store.getState().status !== "connected" || !this.socket) return;
    try {
      this.socket.send(JSON.stringify({ type: "scan" }));
      this.store.setState({ scanning: true });
    } catch (error) {
      logger.warn("Cannot start a scan on the discovery server", error);
    }
  }

  /**
   * Discovery is off but the user never switched it (§7.9.1): looks once, in the background, for
   * a discovery server at the configured address and switches discovery on if one answers within
   * AUTO_ENABLE_TIMEOUT_MS. A choice of the user meanwhile wins.
   */
  private async autoEnable(): Promise<void> {
    const transport = this.o.transport;
    const before = this.o.settings.getState().settings;
    if (!transport || before.discovery || before.discoveryChosen) return;
    const info = await this.fetchInfo(transport, before.discoveryAddress, {
      timeout: AUTO_ENABLE_TIMEOUT_MS,
      opaque: false,
    });
    const now = this.o.settings.getState().settings;
    if (!this.running || now.discovery || now.discoveryChosen) return;
    if (now.discoveryAddress !== before.discoveryAddress) return;
    if (typeof info === "object" && info["service"] === DISCOVERY_SERVICE) {
      logger.info("A discovery server answers: switching discovery on");
      this.o.settings.getState().update({ discovery: true });
    }
  }

  private initialState(status: DiscoveryStatus): DiscoveryState {
    return {
      status,
      address: this.o.settings.getState().settings.discoveryAddress,
      mdnsReady: true,
      instances: [],
      scanning: false,
    };
  }

  private restart(): void {
    this.disconnect();
    this.backoff = undefined;
    const on =
      this.running && this.o.settings.getState().settings.discovery && this.o.transport !== null;
    this.store.setState(this.initialState(on ? "connecting" : "off"), true);
    if (on) void this.detect(this.generation);
  }

  /** Closes the event stream and cancels pending work; late callbacks are ignored. */
  private disconnect(): void {
    this.generation++;
    this.detecting = false;
    this.clearRetry();
    this.clearSilence();
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // already closed
      }
    }
  }

  private clearRetry(): void {
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private clearSilence(): void {
    if (this.silenceTimer !== undefined) clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
  }

  /** Looks again later: after the backoff following a lost connection, else the interval. */
  private scheduleRetry(): void {
    this.clearRetry();
    const delay = this.backoff ?? DETECT_INTERVAL_MS;
    if (this.backoff !== undefined) this.backoff = Math.min(this.backoff * 2, RECONNECT_MAX_MS);
    const generation = this.generation;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (generation === this.generation) void this.detect(generation);
    }, delay);
  }

  /** Not connected: no instances are shown until the server is back. */
  private notConnected(status: DiscoveryStatus, problem?: string): void {
    this.store.setState({
      status,
      problem,
      version: undefined,
      source: undefined,
      mdnsReady: true,
      instances: [],
      scanning: false,
    });
    this.scheduleRetry();
  }

  /**
   * `GET /api/v1/info` (agama-discovery-server §5.3). `opaque: false` skips the `no-cors` request
   * that tells a refused origin from no server: a failure is then "unreachable".
   */
  private async fetchInfo(
    transport: DiscoveryTransport,
    address: string,
    { timeout = INFO_TIMEOUT_MS, opaque = true }: { timeout?: number; opaque?: boolean } = {},
  ): Promise<InfoResult> {
    const url = `${address}/api/v1/info`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      let response: Response;
      try {
        response = await transport.fetch(url, {
          signal: controller.signal,
          cache: "no-store",
          credentials: "omit",
        });
      } catch {
        // CORS failures and connection errors look the same. An opaque request tells them apart,
        // like the instance probe (§7.2.3).
        if (!opaque) return "unreachable";
        try {
          await transport.fetch(url, {
            mode: "no-cors",
            signal: controller.signal,
            cache: "no-store",
            credentials: "omit",
          });
          return "noCors";
        } catch {
          return "unreachable";
        }
      }
      if (!response.ok) return {};
      try {
        const body: unknown = await response.json();
        return isObject(body) ? body : {};
      } catch {
        return {};
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private async detect(generation: number): Promise<void> {
    const transport = this.o.transport;
    if (!transport) return;
    const { address } = this.store.getState();
    this.detecting = true;
    const info = await this.fetchInfo(transport, address);
    if (generation !== this.generation) return;
    this.detecting = false;

    if (info === "unreachable") return this.notConnected("notRunning");
    if (info === "noCors") return this.notConnected("originNotAllowed");
    if (info["service"] !== DISCOVERY_SERVICE) {
      return this.notConnected(
        "incompatible",
        t("Another program answers at %s. It is not the Agama discovery server.", address),
      );
    }
    const version = text(info["version"]) ?? "?";
    if (info["apiVersion"] !== DISCOVERY_API_VERSION) {
      return this.notConnected(
        "incompatible",
        t(
          "The discovery server %s at %s does not offer the API this dashboard uses. Update the discovery server.",
          version,
          address,
        ),
      );
    }
    this.store.setState({ version, source: text(info["source"]) });
    this.openSocket(transport, address, generation);
  }

  /** `GET /api/v1/events` (agama-discovery-server §6) */
  private openSocket(transport: DiscoveryTransport, address: string, generation: number): void {
    const url = new URL("/api/v1/events", address);
    url.protocol = "ws:";
    let socket: WebSocket;
    try {
      socket = transport.createSocket(url.toString());
    } catch (error) {
      logger.warn("Cannot connect to the discovery server", error);
      return this.connectionLost();
    }
    this.socket = socket;
    this.expectMessageWithin(HELLO_TIMEOUT_MS, generation);
    socket.onmessage = (message: MessageEvent) => {
      if (generation !== this.generation) return;
      this.expectMessageWithin(SILENCE_TIMEOUT_MS, generation);
      this.handle(message.data);
    };
    socket.onerror = () => undefined; // a close follows
    socket.onclose = () => {
      if (generation === this.generation) this.connectionLost();
    };
  }

  private expectMessageWithin(ms: number, generation: number): void {
    this.clearSilence();
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = undefined;
      if (generation === this.generation) this.connectionLost();
    }, ms);
  }

  /** The event stream closed, failed or went silent: look for the server again, with backoff. */
  private connectionLost(): void {
    this.disconnect();
    this.backoff ??= RECONNECT_MIN_MS;
    this.store.setState({ status: "connecting", instances: [], scanning: false });
    this.scheduleRetry();
  }

  private handle(data: unknown): void {
    let message: unknown;
    try {
      message = JSON.parse(String(data));
    } catch {
      logger.warn("Invalid message from the discovery server");
      return;
    }
    if (!isObject(message)) return;
    const state = this.store.getState();
    switch (message["type"]) {
      case "hello": {
        // The snapshot of §5.4: the list, or the whole `GET /api/v1/instances` answer.
        const snapshot = message["instances"];
        const list: unknown[] = Array.isArray(snapshot)
          ? snapshot
          : isObject(snapshot) && Array.isArray(snapshot["instances"])
            ? snapshot["instances"]
            : [];
        this.backoff = undefined;
        this.store.setState({
          status: "connected",
          version: text(message["version"]) ?? state.version,
          source: text(message["source"]) ?? state.source,
          mdnsReady: message["mdnsReady"] !== false,
          problem: text(message["problem"]),
          instances: list
            .map(parseDiscoveredInstance)
            .filter((i): i is DiscoveredInstance => i !== undefined)
            .sort(compareDiscovered),
          scanning:
            message["scanning"] === true || (isObject(snapshot) && snapshot["scanning"] === true),
        });
        break;
      }
      case "instanceFound":
      case "instanceUpdated": {
        const instance = parseDiscoveredInstance(message["instance"]);
        if (!instance) break;
        const others = state.instances.filter((i) => i.id !== instance.id);
        this.store.setState({ instances: [...others, instance].sort(compareDiscovered) });
        break;
      }
      case "instanceLost": {
        const id = message["id"];
        this.store.setState({ instances: state.instances.filter((i) => i.id !== id) });
        break;
      }
      case "scanStarted":
        this.store.setState({ scanning: true });
        break;
      case "scanFinished":
        this.store.setState({ scanning: false });
        break;
      case "mdnsState":
        this.store.setState({
          mdnsReady: message["mdnsReady"] !== false,
          problem: text(message["problem"]),
        });
        break;
      case "error":
        logger.warn("The discovery server reported an error", text(message["detail"]));
        break;
      default:
        // keepalive, and event types added later (agama-discovery-server §5)
        break;
    }
  }
}
