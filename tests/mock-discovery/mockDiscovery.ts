/**
 * A mock Agama discovery server (SPECIFICATION.md §13.3) for the e2e tests and manual checks: the
 * REST API and event stream of agama-discovery-server/SPECIFICATION.md §5 and §6, with a fake
 * source like its `--fake` option (§9.3). Instead of watching a file, the instance list is changed
 * through a control API (`POST /__control/…`), like the mock Agama's.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";

/** An observation as in a `--fake` file, plus `state` to show a stale instance */
export interface Observation {
  name: string;
  host: string;
  /** Default 443 */
  port?: number;
  addresses: string[];
  txt?: Record<string, string>;
  /** Default "active" */
  state?: "active" | "stale";
}

export interface MockDiscoveryOptions {
  /** Default 9580; 0 = random */
  port?: number;
  /** Duration of a scan (default 3000 ms) */
  scanMs?: number;
  /** Interval of the keepalive messages (default 25 s) */
  keepaliveMs?: number;
  /** "*" (default) or one allowed origin */
  allowOrigin?: string;
  instances?: Observation[];
  /** Reported version (default "1.0.0-mock") */
  version?: string;
  /** Reported API version (default 1) */
  apiVersion?: number;
}

/** The state that `POST /__control/reset` restores (with the options it is given) */
interface ResetOptions {
  instances?: Observation[];
  mdnsReady?: boolean;
  problem?: string;
  apiVersion?: number;
  allowOrigin?: string;
}

interface InstanceObject {
  id: string;
  name: string;
  host: string;
  hostname: string;
  port: number;
  url: string;
  addresses: { address: string; family: "IPv4" | "IPv6"; scope: string }[];
  txt: Record<string, string>;
  state: "active" | "stale";
  firstSeen: string;
  lastSeen: string;
}

function scopeOf(address: string): string {
  if (address === "127.0.0.1" || address === "::1") return "loopback";
  if (address.startsWith("169.254.") || /^fe[89ab]/i.test(address)) return "link-local";
  if (/^f[cd]/i.test(address)) return "ula";
  if (
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(
      address,
    )
  )
    return "private";
  return "global";
}

/** Fills in what the server's registry derives (agama-discovery-server §5.1, §5.2). */
function toInstance(observation: Observation, firstSeen: string, now: string): InstanceObject {
  const port = observation.port ?? 443;
  const host = observation.host.replace(/\.$/, "");
  const v4 = observation.addresses.filter((a) => !a.includes(":"));
  const v6 = observation.addresses.filter((a) => a.includes(":"));
  return {
    id: `${observation.name.toLowerCase()}._https._tcp.local`,
    name: observation.name,
    host,
    hostname: host.replace(/\.local$/i, ""),
    port,
    url: `https://${host}${port === 443 || port === 433 ? "" : `:${port}`}`,
    addresses: [
      ...v4.map((address) => ({ address, family: "IPv4" as const, scope: scopeOf(address) })),
      ...v6.map((address) => ({ address, family: "IPv6" as const, scope: scopeOf(address) })),
    ],
    txt: observation.txt ?? {},
    state: observation.state ?? "active",
    firstSeen,
    lastSeen: now,
  };
}

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export class MockDiscovery {
  readonly startedAt = new Date().toISOString();
  private readonly requestedPort: number;
  private readonly scanMs: number;
  private readonly keepaliveMs: number;
  private readonly version: string;
  private readonly defaults: Required<Omit<ResetOptions, "problem">> & { problem?: string };
  private apiVersion: number;
  private allowOrigin: string;
  private mdnsReady = true;
  private problem: string | undefined;
  private instances = new Map<string, InstanceObject>();
  private scanning = false;
  private lastScan: string | null = null;
  private scanTimer: NodeJS.Timeout | undefined;
  private scanWaiters: (() => void)[] = [];
  private readonly servers: Server[] = [];
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly clients = new Map<WebSocket, { seq: number; keepalive: NodeJS.Timeout }>();
  private readonly sockets = new Set<Socket>();

  constructor(options: MockDiscoveryOptions = {}) {
    this.requestedPort = options.port ?? 9580;
    this.scanMs = options.scanMs ?? 3000;
    this.keepaliveMs = options.keepaliveMs ?? 25_000;
    this.version = options.version ?? "1.0.0-mock";
    this.defaults = {
      instances: options.instances ?? [],
      mdnsReady: true,
      apiVersion: options.apiVersion ?? 1,
      allowOrigin: options.allowOrigin ?? "*",
    };
    this.apiVersion = this.defaults.apiVersion;
    this.allowOrigin = this.defaults.allowOrigin;
    this.replaceInstances(this.defaults.instances, false);
  }

  get port(): number {
    const address = this.servers[0]?.address();
    return typeof address === "object" && address ? address.port : 0;
  }

  get url(): string {
    return `http://localhost:${this.port}`;
  }

  /** Listens on 127.0.0.1 and, if possible, ::1, like the real server (agama-discovery-server §8.2). */
  async start(): Promise<string> {
    const listen = (host: string, port: number) =>
      new Promise<Server>((resolve, reject) => {
        const server = createServer((req, res) => this.handleRequest(req, res));
        server.on("connection", (socket: Socket) => {
          this.sockets.add(socket);
          socket.on("close", () => this.sockets.delete(socket));
        });
        server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) =>
          this.handleUpgrade(req, socket, head),
        );
        server.once("error", reject);
        server.listen(port, host, () => resolve(server));
      });
    this.servers.push(await listen("127.0.0.1", this.requestedPort));
    try {
      this.servers.push(await listen("::1", this.port));
    } catch {
      // no IPv6 loopback
    }
    return this.url;
  }

  async stop(): Promise<void> {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    for (const [client, { keepalive }] of this.clients) {
      clearInterval(keepalive);
      client.close(1001, "going away");
    }
    for (const socket of this.sockets) socket.destroy();
    await Promise.all(
      this.servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))),
    );
  }

  // ---------------------------------------------------------------- state and events

  private send(client: WebSocket, message: Record<string, unknown>): void {
    const entry = this.clients.get(client);
    if (!entry) return;
    entry.seq += 1;
    client.send(JSON.stringify({ ...message, seq: entry.seq }));
  }

  private broadcast(message: Record<string, unknown>): void {
    for (const client of this.clients.keys()) this.send(client, message);
  }

  private sorted(): InstanceObject[] {
    return [...this.instances.values()].sort(
      (a, b) => a.hostname.localeCompare(b.hostname) || a.id.localeCompare(b.id),
    );
  }

  /** Replaces the list; with `notify`, sends the found, updated and lost (goodbye) events. */
  replaceInstances(observations: Observation[], notify = true): void {
    const now = new Date().toISOString();
    const next = new Map<string, InstanceObject>();
    for (const observation of observations) {
      const id = `${observation.name.toLowerCase()}._https._tcp.local`;
      const previous = this.instances.get(id);
      next.set(id, toInstance(observation, previous?.firstSeen ?? now, now));
    }
    const before = this.instances;
    this.instances = next;
    if (!notify) return;
    for (const [id] of before) {
      if (!next.has(id)) this.broadcast({ type: "instanceLost", id, reason: "goodbye" });
    }
    for (const [id, instance] of next) {
      const old = before.get(id);
      if (!old) this.broadcast({ type: "instanceFound", instance });
      else if (
        JSON.stringify({ ...old, lastSeen: 0 }) !== JSON.stringify({ ...instance, lastSeen: 0 })
      )
        this.broadcast({ type: "instanceUpdated", instance });
    }
  }

  setMdns(mdnsReady: boolean, problem?: string): void {
    this.mdnsReady = mdnsReady;
    this.problem = mdnsReady ? undefined : problem;
    this.broadcast({ type: "mdnsState", mdnsReady, problem: this.problem ?? null });
  }

  reset(options: ResetOptions = {}): void {
    for (const client of this.clients.keys()) client.close(1001, "reset");
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanTimer = undefined;
    this.scanning = false;
    this.lastScan = null;
    this.mdnsReady = options.mdnsReady ?? true;
    this.problem = this.mdnsReady ? undefined : options.problem;
    this.apiVersion = options.apiVersion ?? this.defaults.apiVersion;
    this.allowOrigin = options.allowOrigin ?? this.defaults.allowOrigin;
    this.instances = new Map();
    this.replaceInstances(options.instances ?? this.defaults.instances, false);
  }

  /** Starts a scan or joins the running one; resolves when it ends (agama-discovery-server §4.3). */
  private scan(requestedBy: WebSocket | undefined): Promise<void> {
    const done = new Promise<void>((resolve) => this.scanWaiters.push(resolve));
    if (!this.scanning) {
      this.scanning = true;
      for (const client of this.clients.keys()) {
        this.send(client, {
          type: "scanStarted",
          durationMs: this.scanMs,
          requestedBy: client === requestedBy ? "this" : "other",
        });
      }
      this.scanTimer = setTimeout(() => {
        this.scanTimer = undefined;
        this.scanning = false;
        this.lastScan = new Date().toISOString();
        this.broadcast({
          type: "scanFinished",
          finishedAt: this.lastScan,
          count: this.instances.size,
        });
        for (const resolve of this.scanWaiters.splice(0)) resolve();
      }, this.scanMs);
    }
    return done;
  }

  // ---------------------------------------------------------------- HTTP

  private originAllowed(origin: string | undefined): boolean {
    return origin === undefined || this.allowOrigin === "*" || origin === this.allowOrigin;
  }

  private hostAllowed(req: IncomingMessage): boolean {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    return LOOPBACK_HOSTS.includes(host);
  }

  private corsHeaders(req: IncomingMessage): Record<string, string> {
    const origin = req.headers.origin;
    if (origin === undefined || !this.originAllowed(origin)) return {};
    const headers: Record<string, string> = {
      "Access-Control-Allow-Origin": this.allowOrigin === "*" ? "*" : origin,
      Vary: "Origin",
    };
    if (req.method === "OPTIONS") {
      headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "content-type";
      headers["Access-Control-Max-Age"] = "600";
      if (req.headers["access-control-request-private-network"] === "true") {
        headers["Access-Control-Allow-Private-Network"] = "true";
      }
    }
    return headers;
  }

  private json(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...this.corsHeaders(req),
    });
    res.end(JSON.stringify(body));
  }

  private problemDetails(req: IncomingMessage, res: ServerResponse, status: number, title: string) {
    this.json(req, res, status, { type: "about:blank", title, status });
  }

  private async readBody(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString("utf8");
    return text === "" ? {} : (JSON.parse(text) as unknown);
  }

  private info() {
    return {
      service: "agama-discovery-server",
      version: this.version,
      apiVersion: this.apiVersion,
      startedAt: this.startedAt,
      source: "fake",
      query: "_agama._sub._https._tcp.local",
      refreshSeconds: 60,
      staleAfterSeconds: 150,
      expireAfterSeconds: 600,
      mdnsReady: this.mdnsReady,
      ...(this.problem ? { problem: this.problem } : {}),
    };
  }

  private snapshot() {
    return { instances: this.sorted(), scanning: this.scanning, lastScan: this.lastScan };
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    this.route(req, res).catch(() => {
      if (!res.headersSent) this.problemDetails(req, res, 400, "Bad Request");
    });
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.hostAllowed(req)) return this.problemDetails(req, res, 421, "Misdirected Request");
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";
    if (method === "OPTIONS") {
      res.writeHead(204, this.corsHeaders(req));
      res.end();
      return;
    }
    if (path.startsWith("/__control/") && method === "POST") {
      const body = (await this.readBody(req)) as Record<string, unknown>;
      if (path === "/__control/reset") this.reset(body);
      else if (path === "/__control/instances")
        this.replaceInstances((body["instances"] ?? []) as Observation[]);
      else if (path === "/__control/mdns")
        this.setMdns(body["mdnsReady"] !== false, body["problem"] as string | undefined);
      else return this.problemDetails(req, res, 404, "Not Found");
      return this.json(req, res, 200, { ok: true });
    }
    if (path === "/api/v1/info" && method === "GET") return this.json(req, res, 200, this.info());
    if (path === "/api/v1/instances" && method === "GET")
      return this.json(req, res, 200, this.snapshot());
    if (path === "/api/v1/scan" && method === "POST") {
      const startedAt = new Date().toISOString();
      await this.scan(undefined);
      return this.json(req, res, 200, {
        startedAt,
        finishedAt: this.lastScan,
        cached: false,
        instances: this.sorted(),
      });
    }
    if (path === "/" && method === "GET") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`mock agama-discovery-server ${this.version}: ${this.instances.size} instance(s)\n`);
      return;
    }
    return this.problemDetails(req, res, 404, "Not Found");
  }

  // ---------------------------------------------------------------- WebSocket

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    };
    if (!this.hostAllowed(req)) return refuse("421 Misdirected Request");
    if (path !== "/api/v1/events") return refuse("404 Not Found");
    if (!this.originAllowed(req.headers.origin)) return refuse("403 Forbidden");
    this.wss.handleUpgrade(req, socket, head, (client) => {
      const keepalive = setInterval(
        () => this.send(client, { type: "keepalive", time: new Date().toISOString() }),
        this.keepaliveMs,
      );
      this.clients.set(client, { seq: 0, keepalive });
      client.send(
        JSON.stringify({
          type: "hello",
          apiVersion: this.apiVersion,
          version: this.version,
          source: "fake",
          mdnsReady: this.mdnsReady,
          ...(this.problem ? { problem: this.problem } : {}),
          instances: this.sorted(),
          scanning: this.scanning,
        }),
      );
      client.on("message", (data: Buffer) => {
        let message: unknown;
        try {
          message = JSON.parse(data.toString("utf8"));
        } catch {
          return this.send(client, { type: "error", detail: "Invalid JSON" });
        }
        if ((message as { type?: unknown } | null)?.type === "scan") void this.scan(client);
        else this.send(client, { type: "error", detail: "Unknown message type" });
      });
      client.on("close", () => {
        clearInterval(this.clients.get(client)?.keepalive);
        this.clients.delete(client);
      });
    });
  }
}
