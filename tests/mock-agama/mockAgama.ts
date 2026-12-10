import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import type { Duplex } from "node:stream";
import { gzipSync } from "node:zlib";
import { generate } from "selfsigned";
import { WebSocketServer, type WebSocket } from "ws";
import { startFakeShell } from "./terminal.ts";
import { corsHeaders } from "./cors.ts";
import { loadPreset, loadRecording, PRESET_NAMES, RECORDING_NAMES } from "./fixtures.ts";
import { createToken, verifyToken, type VerifyResult } from "./jwt.ts";
import {
  applyEvent,
  clone,
  computeIssues,
  deriveEvents,
  isPlainObject,
  mergeConfig,
  withoutQuestions,
} from "./state.ts";
import type {
  AgamaEvent,
  JsonObject,
  MockState,
  Mode,
  PresetName,
  Question,
  RecordedEvent,
  RecordingName,
  Status,
} from "./types.ts";

/**
 * Mock Agama HTTPS server for unit and e2e tests (SPECIFICATION.md §13.3).
 *
 * It reproduces the behaviour recorded from a real instance (fixtures/README.md): the REST API of
 * §2.1 with Problem Details errors, CORS with A1's explicit header list, and the event WebSocket
 * with A2's `?token=` authentication. `legacy: true` turns A1 and A2 off, to test `agamaTooOld`.
 *
 * Tests drive it in-process through the public methods, or over HTTP through `/__control/*`, which
 * only answers loopback clients.
 */

export interface MockAgamaOptions {
  /** label used in logs and `/__control/info` */
  name?: string;
  /** listen address; default 127.0.0.1 */
  host?: string;
  /** 0 picks a free port */
  port?: number;
  /** `inst.cors` value: an exact origin, "*" (default), or null for an instance booted without it */
  cors?: string | null;
  /** root password accepted by `POST /api/auth`; default "agama" */
  password?: string;
  /** an Agama build without A1 and A2 */
  legacy?: boolean;
  /**
   * Treat every request as logged in: protected endpoints and the WebSockets need no token, and
   * `GET /api/auth` answers 200, so a client such as the Agama web UI starts logged in.
   */
  noAuth?: boolean;
  /** initial state; default "initial" (freshly booted, nothing configured) */
  preset?: PresetName;
  /** speed of recorded timelines: 1 = real time, 0.01 = 100× faster; default 1 */
  timeScale?: number;
  /** token lifetime; default 24 h like Agama */
  tokenTtlSeconds?: number;
  /**
   * Reported instead of the recorded global addresses of the non-loopback NICs in `/api/system`
   * (IPv4, e.g. "127.0.0.1"), so the dashboard's IP switch (§7.2.4) reaches this mock and never a
   * real host; global IPv6 addresses are dropped. Default: the recorded addresses.
   */
  advertiseIp?: string;
}

export interface ScenarioStep {
  /** wait this long (real milliseconds, not scaled) after the previous step */
  afterMs: number;
  preset?: PresetName;
  state?: StatePatch;
  /** events to send instead of the derived ones */
  events?: AgamaEvent[];
  replay?: ReplayRequest;
  mode?: Mode;
  dropSockets?: boolean;
}

/** A scripted timeline, for example loaded from a JSON file by the CLI (`--scenario`). */
export interface Scenario {
  preset?: PresetName;
  steps: ScenarioStep[];
}

export interface ReplayRequest {
  recording: RecordingName;
  /** state the recording ends in; default: the current state */
  preset?: PresetName;
  /** keep recorded question events (and the time the question blocked); default false */
  includeQuestions?: boolean;
}

export type StatePatch = Partial<Omit<MockState, "status">> & { status?: Partial<Status> };

/** A question to add: `class` and `text`, plus any extra Agama question fields. */
export type NewQuestion = Pick<Question, "class" | "text"> & Record<string, unknown>;

export interface RequestLogEntry {
  time: number;
  method: string;
  path: string;
  status: number;
}

const PROBLEM_BASE = "tag:agama.opensuse.org,2026:problems/";
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const LOG_LIMIT = 5000;

class HttpError extends Error {
  readonly status: number;
  readonly kind: string;
  readonly title: string;
  readonly extra: JsonObject;
  constructor(status: number, kind: string, title: string, detail: string, extra: JsonObject = {}) {
    super(detail);
    this.status = status;
    this.kind = kind;
    this.title = title;
    this.extra = extra;
  }
}

function isLoopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

/** Validation of the few config properties the dashboard's flows touch; message format as Agama's. */
export function validateConfig(config: unknown): string[] {
  if (!isPlainObject(config)) return [`${JSON.stringify(config)} is not of type "object". `];
  const errors: string[] = [];
  const check = (value: unknown, type: "string" | "boolean", path: string): void => {
    if (value !== undefined && typeof value !== type) {
      errors.push(`${JSON.stringify(value)} is not of type "${type}". ${path}`);
    }
  };
  const product = config["product"];
  if (product !== undefined && !isPlainObject(product)) {
    errors.push(`${JSON.stringify(product)} is not of type "object". /product`);
  } else if (isPlainObject(product)) {
    check(product["id"], "string", "/product/id");
  }
  const root = config["root"];
  if (isPlainObject(root)) {
    check(root["password"], "string", "/root/password");
    check(root["hashedPassword"], "boolean", "/root/hashedPassword");
    check(root["sshPublicKey"], "string", "/root/sshPublicKey");
  }
  return errors;
}

export class MockAgama {
  readonly name: string;
  readonly cors: string | null;
  readonly legacy: boolean;
  readonly noAuth: boolean;
  readonly password: string;
  readonly advertiseIp: string | undefined;
  /** Real time per recorded time; a reset may change it for one test (`/__control/reset`) */
  timeScale: number;
  private readonly defaultTimeScale: number;
  readonly tokenTtlSeconds: number;

  state: MockState;
  mode: Mode = "normal";
  readonly requestLog: RequestLogEntry[] = [];
  readonly eventLog: AgamaEvent[] = [];

  private readonly host: string;
  private readonly requestedPort: number;
  private readonly secret = randomBytes(32).toString("hex");
  private server: Server | null = null;
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly clients = new Set<WebSocket>();
  private readonly sockets = new Set<Socket>();
  private readonly held = new Set<Duplex>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private nextTaskId = 1000;
  private nextQuestionId = 100;
  private activeReplays = 0;

  constructor(options: MockAgamaOptions = {}) {
    this.name = options.name ?? "agama";
    this.host = options.host ?? "127.0.0.1";
    this.requestedPort = options.port ?? 0;
    this.cors = options.cors === undefined ? "*" : options.cors;
    this.legacy = options.legacy ?? false;
    this.noAuth = options.noAuth ?? false;
    this.password = options.password ?? "agama";
    this.timeScale = options.timeScale ?? 1;
    this.defaultTimeScale = this.timeScale;
    this.tokenTtlSeconds = options.tokenTtlSeconds ?? 24 * 60 * 60;
    this.advertiseIp = options.advertiseIp;
    this.state = loadPreset(options.preset ?? "initial");
  }

  get port(): number {
    return (this.server?.address() as AddressInfo | null)?.port ?? 0;
  }

  get url(): string {
    return `https://localhost:${this.port}`;
  }

  /** Number of open event WebSockets. */
  get clientCount(): number {
    return this.clients.size;
  }

  async start(): Promise<string> {
    const pems = await generate([{ name: "commonName", value: "agama" }], {
      keySize: 2048,
      extensions: [
        {
          name: "subjectAltName",
          altNames: [
            { type: 2, value: "agama" },
            { type: 2, value: "agama.local" },
            { type: 2, value: "localhost" },
            { type: 7, ip: "127.0.0.1" },
          ],
        },
      ],
    });
    const server = createServer({ key: pems.private, cert: pems.cert }, (req, res) => {
      this.handleRequest(req, res).catch((error: unknown) => this.sendError(res, error));
    });
    server.on("connection", (socket: Socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) =>
      this.handleUpgrade(req, socket, head),
    );
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.requestedPort, this.host, () => resolve());
    });
    return this.url;
  }

  async stop(): Promise<void> {
    this.cancelTimers();
    for (const client of this.clients) client.terminate();
    for (const socket of this.held) socket.destroy();
    for (const socket of this.sockets) socket.destroy();
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------- state and events

  /** Sends events to every open event WebSocket, as one burst. Nothing is sent unless `normal`. */
  emit(events: AgamaEvent[]): void {
    if (this.mode !== "normal") return;
    for (const event of events) {
      this.eventLog.push(event);
      const message = JSON.stringify(event);
      for (const client of this.clients) {
        if (client.readyState === client.OPEN) client.send(message);
      }
    }
    if (this.eventLog.length > LOG_LIMIT) this.eventLog.splice(0, this.eventLog.length - LOG_LIMIT);
  }

  /**
   * Changes the state and sends the events Agama would send for that change (or `events`, when
   * given). Returns the events.
   */
  setState(patch: StatePatch & { preset?: PresetName }, events?: AgamaEvent[]): AgamaEvent[] {
    const prev = clone(this.state);
    const { preset, status, ...rest } = patch;
    const next: MockState = preset ? loadPreset(preset) : clone(this.state);
    Object.assign(next, clone(rest));
    if (status) next.status = { ...next.status, ...clone(status) };
    this.state = next;
    const sent = events ?? deriveEvents(prev, next);
    this.emit(sent);
    return sent;
  }

  /** Adds a pending question (`QuestionAdded`), returning its id. */
  addQuestion(question: NewQuestion): number {
    const id = this.nextQuestionId++;
    this.state.questions.push({
      ...clone(question),
      class: question.class,
      text: question.text,
      id,
    });
    this.emit([{ type: "QuestionAdded", id }]);
    return id;
  }

  /** Answers a question (`QuestionAnswered`). Like Agama, it stays listed until deleted. */
  answerQuestion(id: number, answer: unknown): void {
    const question = this.state.questions.find((q) => q.id === id);
    if (!question) throw new HttpError(404, "not-found", "Not found", `No question ${id}`);
    question.answer = answer;
    this.emit([{ type: "QuestionAnswered", id }]);
  }

  /** Removes a question without an event, as the asking Agama service does. */
  deleteQuestion(id: number): void {
    this.state.questions = this.state.questions.filter((q) => q.id !== id);
  }

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    if (this.mode === "hang") {
      for (const socket of this.held) socket.destroy();
      this.held.clear();
    }
    this.mode = mode;
    if (mode === "down") {
      // Like a rebooting instance: TCP closes without a WebSocket close frame (fixtures/README.md).
      this.dropSockets();
      for (const socket of this.sockets) socket.destroy();
    }
  }

  /** Closes every event WebSocket abruptly (no close frame): the browser sees code 1006. */
  dropSockets(): void {
    for (const client of this.clients) client.terminate();
    this.clients.clear();
  }

  reset(preset: PresetName = "initial", timeScale = this.defaultTimeScale): void {
    this.cancelTimers();
    this.timeScale = timeScale;
    this.setMode("normal");
    this.state = loadPreset(preset);
    this.requestLog.length = 0;
    this.eventLog.length = 0;
  }

  /**
   * Replays a recorded event timeline (scaled by `timeScale`). Each event updates the state before
   * it is sent, so REST answers always match the events; scope-only events take their data from
   * `target`, the state the recording ends in. Task ids are renumbered to stay unique.
   */
  replay(recording: RecordedEvent[], target: MockState, onDone?: () => void): void {
    const ids = new Map<number, number>();
    const renumber = (event: AgamaEvent): AgamaEvent => {
      const task = event["task"];
      if (!isPlainObject(task) || typeof task["id"] !== "number") return clone(event);
      let id = ids.get(task["id"]);
      if (id === undefined) {
        id = this.nextTaskId++;
        ids.set(task["id"], id);
      }
      return { ...clone(event), task: { ...task, id } };
    };

    const groups = new Map<number, AgamaEvent[]>();
    for (const { t, event } of recording) groups.set(t, [...(groups.get(t) ?? []), event]);
    const times = [...groups.keys()].sort((a, b) => a - b);

    this.activeReplays++;
    times.forEach((t, index) => {
      this.after(t * this.timeScale, () => {
        const events = (groups.get(t) ?? []).map(renumber);
        for (const event of events) applyEvent(this.state, event, target);
        this.emit(events);
        if (index === times.length - 1) {
          this.state.config = clone(target.config);
          this.state.issues = clone(target.issues);
          this.state.proposal = clone(target.proposal);
          this.state.system = clone(target.system);
          this.state.extendedConfig = clone(target.extendedConfig);
          this.state.storageModel = clone(target.storageModel);
          this.activeReplays--;
          onDone?.();
        }
      });
    });
  }

  replayByName(request: ReplayRequest): void {
    if (!RECORDING_NAMES.includes(request.recording)) {
      throw new HttpError(
        400,
        "bad-request",
        "Bad request",
        `Unknown recording ${request.recording}`,
      );
    }
    const recording = loadRecording(request.recording);
    const target = request.preset ? loadPreset(request.preset) : clone(this.state);
    this.replay(request.includeQuestions ? recording : withoutQuestions(recording), target);
  }

  /** Runs a scenario's steps one after another. */
  runScenario(scenario: Scenario): void {
    if (scenario.preset) this.setState({ preset: scenario.preset });
    let delay = 0;
    for (const step of scenario.steps) {
      delay += step.afterMs;
      this.after(delay, () => this.runStep(step));
    }
  }

  private runStep(step: ScenarioStep): void {
    if (step.mode) this.setMode(step.mode);
    if (step.dropSockets) this.dropSockets();
    if (step.preset || step.state)
      this.setState(
        { ...step.state, ...(step.preset ? { preset: step.preset } : {}) },
        step.events,
      );
    else if (step.events) this.emit(step.events);
    if (step.replay) this.replayByName(step.replay);
  }

  /** Runs `fn` after `ms` real milliseconds; cancelled by reset() and stop(). */
  private after(ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  private cancelTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.activeReplays = 0;
  }

  // ---------------------------------------------------------------- HTTP

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "https://mock");
    if (url.pathname.startsWith("/__control")) return this.handleControl(req, res, url);

    if (this.mode === "down") {
      req.socket.destroy();
      return;
    }
    if (this.mode === "hang") {
      this.held.add(req.socket);
      return;
    }

    const started = Date.now();
    res.on("finish", () => {
      this.requestLog.push({
        time: started,
        method: req.method ?? "",
        path: url.pathname,
        status: res.statusCode,
      });
      if (this.requestLog.length > LOG_LIMIT) this.requestLog.shift();
    });

    if (req.method === "OPTIONS") {
      res.writeHead(200, { ...corsHeaders(this.corsOptions(), true), "content-length": "0" });
      res.end();
      return;
    }

    if (!url.pathname.startsWith("/api/")) return this.handleWebUi(req, res, url);
    await this.handleApi(req, res, url);
  }

  /** `/api/system` with the NIC addresses replaced per {@link MockAgamaOptions.advertiseIp}. */
  private advertised(system: unknown): unknown {
    const ip = this.advertiseIp;
    if (ip === undefined) return system;
    const copy = clone(system) as { network?: { devices?: unknown[] } };
    for (const device of copy.network?.devices ?? []) {
      if (!isPlainObject(device) || device["type"] === "loopback") continue;
      const ipConfig = device["ipConfig"];
      if (!isPlainObject(ipConfig) || !Array.isArray(ipConfig["addresses"])) continue;
      const addresses = ipConfig["addresses"].filter(
        (a): a is string => typeof a === "string" && a.toLowerCase().startsWith("fe80:"),
      );
      ipConfig["addresses"] = [`${ip}/24`, ...addresses];
    }
    return copy;
  }

  private corsOptions() {
    return { origin: this.cors, legacy: this.legacy };
  }

  private send(
    res: ServerResponse,
    status: number,
    body?: unknown,
    headers: Record<string, string> = {},
  ): void {
    const raw = body === undefined || typeof body === "string" || Buffer.isBuffer(body);
    let payload: string | Buffer;
    if (body === undefined) payload = "";
    else if (typeof body === "string" || Buffer.isBuffer(body)) payload = body;
    else payload = JSON.stringify(body);
    res.writeHead(status, {
      ...(raw ? {} : { "content-type": "application/json" }),
      "x-api-version": "2",
      "cache-control": "no-store",
      ...corsHeaders(this.corsOptions(), false),
      "content-length": String(Buffer.byteLength(payload)),
      ...headers,
    });
    res.end(payload);
  }

  private sendError(res: ServerResponse, error: unknown): void {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const problem =
      error instanceof HttpError
        ? error
        : new HttpError(500, "internal-error", "Internal error", String(error));
    this.send(res, problem.status, JSON.stringify(this.problemBody(problem)), {
      "content-type": "application/problem+json",
    });
  }

  private problemBody(problem: HttpError): JsonObject {
    return {
      type: PROBLEM_BASE + problem.kind,
      title: problem.title,
      detail: problem.message,
      ...problem.extra,
    };
  }

  private async readJson(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY_BYTES)
        throw new HttpError(413, "payload-too-large", "Payload too large", "Body too large");
      chunks.push(chunk as Buffer);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    try {
      return text === "" ? undefined : (JSON.parse(text) as unknown);
    } catch (error) {
      throw new HttpError(400, "invalid-json", "Invalid JSON", (error as Error).message);
    }
  }

  private authenticate(
    req: IncomingMessage,
    url: URL,
    allowQueryToken: boolean,
  ): VerifyResult | null {
    const authorization = req.headers.authorization;
    let token: string | undefined;
    if (authorization?.startsWith("Bearer ")) token = authorization.slice("Bearer ".length).trim();
    // A2: the query parameter is accepted for the WebSocket handshake only.
    if (!token && allowQueryToken && !this.legacy)
      token = url.searchParams.get("token") || undefined;
    if (!token) token = /(?:^|;\s*)agamaToken=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    return token ? verifyToken(token, this.secret) : null;
  }

  /** Why the request is not authenticated, or null when it is (always, with `noAuth`). */
  private unauthorizedDetail(
    req: IncomingMessage,
    url: URL,
    allowQueryToken: boolean,
  ): string | null {
    if (this.noAuth) return null;
    const result = this.authenticate(req, url, allowQueryToken);
    if (result === null) return "Authentication token is missing";
    return result.ok ? null : `Invalid authentication token: ${result.reason}`;
  }

  private requireAuth(req: IncomingMessage, url: URL): void {
    const detail = this.unauthorizedDetail(req, url, false);
    if (detail) throw new HttpError(401, "unauthorized", "Unauthorized", detail);
  }

  private async handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const route = `${req.method} ${url.pathname}`;

    if (route === "GET /api/ping") return this.send(res, 200, { status: "success" });
    if (route === "POST /api/auth") {
      const body = await this.readJson(req);
      const password = isPlainObject(body) ? body["password"] : undefined;
      if (password !== this.password) {
        throw new HttpError(
          401,
          "unauthorized",
          "Unauthorized",
          "Authentication failed: Auth_Err (7)",
        );
      }
      const token = createToken(this.secret, this.tokenTtlSeconds);
      return this.send(res, 200, { token }, { "set-cookie": `agamaToken=${token}; HttpOnly` });
    }

    this.requireAuth(req, url);
    const state = this.state;
    switch (route) {
      case "GET /api/auth":
        return this.send(res, 200);
      case "DELETE /api/auth":
        return this.send(res, 200, undefined, { "set-cookie": "agamaToken=; HttpOnly; Max-Age=0" });
      case "GET /api/status":
        return this.send(res, 200, state.status);
      case "GET /api/system":
        return this.send(res, 200, this.advertised(state.system));
      case "GET /api/config":
        return this.send(res, 200, state.config);
      case "GET /api/extended_config":
        return this.send(res, 200, mergeConfig(state.extendedConfig, state.config));
      case "GET /api/issues":
        return this.send(res, 200, state.issues);
      case "GET /api/questions":
        return this.send(res, 200, state.questions);
      case "GET /api/proposal":
        return state.proposal === null ? this.send(res, 404) : this.send(res, 200, state.proposal);
      case "PUT /api/config":
      case "PATCH /api/config":
        return this.handleConfig(req, res, req.method === "PUT");
      case "POST /api/action":
        return this.handleAction(req, res);
      case "POST /api/private/profile/validate":
        return this.handleValidate(req, res);
      case "POST /api/private/profile/evaluate":
        return this.handleEvaluate(req, res);
      case "GET /api/terminal/ws":
        // Like axum without the upgrade headers; a build without the terminal answers 404.
        return this.legacy
          ? this.send(res, 404)
          : this.send(res, 400, "Connection header did not include 'upgrade'", {
              "content-type": "text/plain; charset=utf-8",
            });
      case "GET /api/private/storage_model":
        return this.send(res, 200, state.storageModel);
      case "GET /api/private/download_logs":
        return this.send(res, 200, gzipSync(`mock-agama ${this.name} logs\n`), {
          "content-type": "application/gzip",
          "content-disposition": 'attachment; filename="agama-logs.tar.gz"',
        });
      default:
        return this.send(res, 404);
    }
  }

  private async handleConfig(
    req: IncomingMessage,
    res: ServerResponse,
    replace: boolean,
  ): Promise<void> {
    const body = await this.readJson(req);
    let next: unknown;
    if (replace) next = body;
    else if (isPlainObject(body) && isPlainObject(body["update"]))
      next = mergeConfig(this.state.config, body["update"]);
    else throw new HttpError(400, "bad-request", "Bad request", 'Expected {"update": <config>}');

    const errors = validateConfig(next);
    if (errors.length > 0) throw this.schemaError(errors);
    if (this.state.status.stage !== "configuring") {
      throw new HttpError(
        409,
        "conflict",
        "Conflict",
        "The configuration cannot change after the installation started",
      );
    }
    const config = next as JsonObject;
    const productOf = (c: JsonObject) =>
      isPlainObject(c["product"]) ? c["product"]["id"] : undefined;
    const productChanged =
      productOf(config) !== undefined && productOf(config) !== productOf(this.state.config);

    this.state.config = clone(config);
    const recording = productChanged
      ? withoutQuestions(loadRecording("select-product"))
      : loadRecording("set-root-password");
    this.replay(recording, this.targetFor(config));
    this.send(res, 200);
  }

  /** The state a configuration leads to, built from the recorded presets. */
  private targetFor(config: JsonObject): MockState {
    const issues = computeIssues(config, loadPreset("initial").issues);
    const hasProduct = !issues.some((issue) => issue.class === "noProduct");
    const hasAuth = !issues.some((issue) => issue.class === "noAuth");
    const { proposal, system, extendedConfig, storageModel } = loadPreset(
      hasProduct ? (hasAuth ? "ready" : "product") : "initial",
    );
    return {
      ...clone(this.state),
      config: clone(config),
      issues,
      proposal,
      system,
      extendedConfig,
      storageModel,
    };
  }

  private schemaError(errors: string[]): HttpError {
    return new HttpError(
      400,
      "schema-validation-failed",
      "Schema validation failed",
      "The provided configuration does not match the required schema",
      { errors },
    );
  }

  private async handleAction(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await this.readJson(req);
    const { stage, tasks } = this.state.status;
    const conflict = (detail: string) =>
      new HttpError(422, "action-rejected", "Action rejected", detail);

    if (isPlainObject(body) && "install" in body) {
      if (stage !== "configuring" || tasks.length > 0 || this.activeReplays > 0)
        throw conflict("The installer is busy");
      if (this.state.issues.length > 0) throw conflict("The configuration has issues");
      const target = { ...clone(this.state), proposal: loadPreset("finished").proposal };
      this.replay(loadRecording("install"), target);
      return this.send(res, 200);
    }
    if (isPlainObject(body) && typeof body["finish"] === "string") {
      if (stage !== "finished") throw conflict("The installation has not finished");
      this.send(res, 200);
      // The machine reboots (or powers off): the installer disappears shortly after answering.
      this.after(200, () => this.setMode("down"));
      return;
    }
    if (isPlainObject(body) && "probe" in body) {
      this.replay(loadRecording("set-root-password"), clone(this.state));
      return this.send(res, 200);
    }
    throw new HttpError(
      400,
      "bad-request",
      "Bad request",
      `Unknown action ${JSON.stringify(body)}`,
    );
  }

  private async handleValidate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const profile = this.profileText(await this.readJson(req));
    let config: unknown;
    try {
      config = JSON.parse(profile);
    } catch (error) {
      throw new HttpError(400, "invalid-json", "Invalid JSON", (error as Error).message);
    }
    const errors = validateConfig(config);
    if (errors.length > 0) throw this.schemaError(errors);
    this.send(res, 200);
  }

  /**
   * The mock cannot run Jsonnet. JSON-compatible input is returned pretty-printed (3 spaces, like
   * Agama), and `error "<message>"` produces Agama's evaluation error.
   */
  private async handleEvaluate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const profile = this.profileText(await this.readJson(req));
    const failure = /\berror\s+["']([^"']*)["']/.exec(profile);
    const fail = (message: string) =>
      new HttpError(
        400,
        "bad-request",
        "Profile validation failed",
        `Jsonnet evaluation failed:\n${message}\n`,
      );
    if (failure) throw fail(`RUNTIME ERROR: ${failure[1]}\n\tprofile.jsonnet:1:1`);
    try {
      this.send(res, 200, `${JSON.stringify(JSON.parse(profile), null, 3)}\n`, {
        "content-type": "application/json",
      });
    } catch {
      throw fail("mock-agama supports only JSON-compatible Jsonnet");
    }
  }

  private profileText(body: unknown): string {
    if (isPlainObject(body) && typeof body["profile"] === "string") return body["profile"];
    throw new HttpError(400, "bad-request", "Bad request", 'Expected {"profile": "<text>"}');
  }

  /** `/login?token=` handoff and a stand-in for the Agama web UI (SPECIFICATION.md §7.6). */
  private handleWebUi(req: IncomingMessage, res: ServerResponse, url: URL): void {
    if (url.pathname === "/login") {
      const token = url.searchParams.get("token") ?? "";
      return this.send(res, 307, undefined, {
        location: "/",
        "set-cookie": `agamaToken=${token}; HttpOnly`,
      });
    }
    const loggedIn = this.authenticate(req, url, false)?.ok === true;
    const html = `<!doctype html><title>Agama (mock)</title><h1>Mock Agama web UI: ${this.name}</h1><p id="login-state">${loggedIn ? "logged in" : "not logged in"}</p>`;
    this.send(res, 200, html, { "content-type": "text/html; charset=utf-8" });
  }

  // ---------------------------------------------------------------- WebSocket

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url ?? "/", "https://mock");
    // The terminal (agama-server terminal/web.rs) is newer than A1 and A2: not in a legacy build.
    const terminal = url.pathname === "/api/terminal/ws" && !this.legacy;
    if (this.mode === "down" || (url.pathname !== "/api/ws" && !terminal)) {
      socket.destroy();
      return;
    }
    if (this.mode === "hang") {
      this.held.add(socket);
      return;
    }
    const detail = this.unauthorizedDetail(req, url, true);
    if (detail) {
      const body = JSON.stringify({
        type: `${PROBLEM_BASE}unauthorized`,
        title: "Unauthorized",
        detail,
      });
      socket.end(
        `HTTP/1.1 401 Unauthorized\r\ncontent-type: application/problem+json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`,
      );
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (client) => {
      if (terminal) return startFakeShell(client, this.name);
      this.clients.add(client);
      client.on("close", () => this.clients.delete(client));
      client.on("message", () => {
        // Agama reads and ignores client messages.
      });
    });
  }

  // ---------------------------------------------------------------- control API

  private async handleControl(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const reply = (status: number, body?: unknown) => {
      const payload = body === undefined ? "" : JSON.stringify(body);
      res.writeHead(status, {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(payload)),
      });
      res.end(payload);
    };
    if (!isLoopback(req.socket.remoteAddress))
      return reply(403, { error: "control API is loopback only" });

    const body = req.method === "POST" ? await this.readJson(req) : undefined;
    const object = isPlainObject(body) ? body : {};
    try {
      switch (`${req.method} ${url.pathname}`) {
        case "GET /__control/info":
          return reply(200, {
            name: this.name,
            url: this.url,
            cors: this.cors,
            legacy: this.legacy,
            noAuth: this.noAuth,
            mode: this.mode,
            clients: this.clients.size,
            presets: PRESET_NAMES,
            recordings: RECORDING_NAMES,
          });
        case "GET /__control/state":
          return reply(200, this.state);
        case "POST /__control/state": {
          const { events, ...patch } = object as StatePatch & {
            preset?: PresetName;
            events?: AgamaEvent[];
          };
          return reply(200, { events: this.setState(patch, events) });
        }
        case "POST /__control/events":
          this.emit(Array.isArray(body) ? (body as AgamaEvent[]) : []);
          return reply(200, {});
        case "POST /__control/replay":
          this.replayByName(object as unknown as ReplayRequest);
          return reply(200, {});
        case "POST /__control/scenario":
          this.runScenario(object as unknown as Scenario);
          return reply(200, {});
        case "POST /__control/questions":
          return reply(200, { id: this.addQuestion(object as NewQuestion) });
        case "POST /__control/questions/answer":
          this.answerQuestion(object["id"] as number, object["answer"]);
          return reply(200, {});
        case "POST /__control/questions/delete":
          this.deleteQuestion(object["id"] as number);
          return reply(200, {});
        case "POST /__control/mode": {
          // Answer first: "down" destroys every connection, including this one.
          const mode = object["mode"] as Mode;
          res.once("finish", () => this.setMode(mode));
          return reply(200, {});
        }
        case "POST /__control/ws/drop":
          this.dropSockets();
          return reply(200, {});
        case "POST /__control/reset":
          this.reset(
            (object["preset"] as PresetName | undefined) ?? "initial",
            typeof object["timeScale"] === "number" ? object["timeScale"] : undefined,
          );
          return reply(200, {});
        case "GET /__control/requests":
          return reply(200, this.requestLog);
        case "DELETE /__control/requests":
          this.requestLog.length = 0;
          return reply(200, {});
        case "GET /__control/events":
          return reply(200, this.eventLog);
        case "DELETE /__control/events":
          this.eventLog.length = 0;
          return reply(200, {});
        default:
          return reply(404, { error: `unknown control route ${req.method} ${url.pathname}` });
      }
    } catch (error) {
      return reply(error instanceof HttpError ? error.status : 500, {
        error: String((error as Error).message),
      });
    }
  }
}
