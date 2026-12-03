/**
 * An in-memory Agama for unit tests of the instance manager: a fake `fetch` and a fake WebSocket
 * factory, sharing one state per address. Behaviour follows the A1/A2 API (SPECIFICATION.md §2).
 */
import type { AgamaEvent, Issue, Question, Status } from "../api/types";

type Json = Record<string, unknown>;

const encode = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A JWT the dashboard can decode (`exp` in seconds). */
export function fakeJwt(expMs: number, id = 0): string {
  return `${encode({ alg: "HS256" })}.${encode({ exp: Math.floor(expMs / 1000), id })}.sig`;
}

export class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  closed = false;

  constructor(readonly url: string) {}

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  fail(): void {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }

  emit(event: AgamaEvent | string): void {
    this.onmessage?.({ data: typeof event === "string" ? event : JSON.stringify(event) });
  }

  /** The server goes away (e.g. reboot, close code 1006). */
  drop(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
}

export interface FakeInstance {
  password: string;
  /** false: every request fails like an unreachable host */
  up: boolean;
  /** true: requests never answer (until aborted) */
  hang: boolean;
  /** true: CORS works but Bearer requests and the token socket fail (no A1/A2) */
  legacy: boolean;
  tokenLifetimeMs: number;
  validTokens: Set<string>;
  status: Status;
  issues: Issue[];
  questions: Question[];
  system: Json;
  config: Json;
  /** `GET /api/proposal`; undefined answers 404 */
  proposal?: Json | undefined;
  /** Bodies of `POST /api/action` */
  actions: Json[];
  /** Rejects `POST /api/action` with this Problem */
  actionError?: { status: number; title: string; detail?: string } | undefined;
  sockets: FakeSocket[];
  /** "METHOD /path" of every request that reached the instance */
  requests: string[];
}

export class FakeAgama {
  readonly instances = new Map<string, FakeInstance>();
  private tokenCount = 0;
  /** Opened sockets answer at once; set to false to control opening by hand. */
  autoOpen = true;

  constructor(private readonly now: () => number = Date.now) {}

  add(origin: string, patch: Partial<FakeInstance> = {}): FakeInstance {
    const instance: FakeInstance = {
      password: "agama",
      up: true,
      hang: false,
      legacy: false,
      tokenLifetimeMs: 24 * 60 * 60_000,
      validTokens: new Set(),
      status: { stage: "configuring", tasks: [], progresses: [] },
      issues: [],
      questions: [],
      system: {},
      config: {},
      actions: [],
      sockets: [],
      requests: [],
      ...patch,
    };
    this.instances.set(origin, instance);
    return instance;
  }

  get(origin: string): FakeInstance {
    const instance = this.instances.get(origin);
    if (!instance) throw new Error(`no fake instance ${origin}`);
    return instance;
  }

  /** The open sockets of an instance */
  openSockets(origin: string): FakeSocket[] {
    return this.get(origin).sockets.filter((s) => s.readyState === 1 && !s.closed);
  }

  fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const instance = this.instances.get(url.origin);
    if (!instance || !instance.up) return Promise.reject(new TypeError("Failed to fetch"));
    if (instance.hang) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    }
    if (init?.mode === "no-cors") return Promise.resolve(new Response(null, { status: 200 }));
    const method = init?.method ?? "GET";
    instance.requests.push(`${method} ${url.pathname}`);
    const headers = new Headers(init?.headers);
    const bearer = headers.get("authorization")?.replace(/^Bearer /, "");
    if (instance.legacy && bearer) return Promise.reject(new TypeError("CORS preflight failed"));
    const authorized = bearer !== undefined && instance.validTokens.has(bearer);
    const json = (body: unknown, status = 200) => Promise.resolve(Response.json(body, { status }));
    const unauthorized = () => json({ title: "Unauthorized", status: 401 }, 401);

    switch (`${method} ${url.pathname}`) {
      case "GET /api/ping":
        return json({ status: "success" });
      case "POST /api/auth": {
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Json;
        if (body["password"] !== instance.password) return unauthorized();
        const token = fakeJwt(this.now() + instance.tokenLifetimeMs, ++this.tokenCount);
        instance.validTokens.add(token);
        return json({ token });
      }
      case "GET /api/auth":
        return authorized ? json(null) : unauthorized();
      case "DELETE /api/auth":
        return json(null);
    }
    if (!authorized) return unauthorized();
    const body = () => JSON.parse(typeof init?.body === "string" ? init.body : "null") as unknown;
    const problem = (title: string, detail: string, status = 400) =>
      json({ title, detail, status }, status);
    switch (`${method} ${url.pathname}`) {
      case "PATCH /api/config": {
        const update = (body() as Json)["update"] as Json;
        instance.config = { ...instance.config, ...update };
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      case "POST /api/action": {
        if (instance.actionError) {
          return json(instance.actionError, instance.actionError.status);
        }
        instance.actions.push(body() as Json);
        return Promise.resolve(new Response(null, { status: 200 }));
      }
      case "GET /api/proposal":
        return instance.proposal ? json(instance.proposal) : json({ title: "Not Found" }, 404);
      case "GET /api/private/download_logs":
        return Promise.resolve(
          new Response("logs", {
            status: 200,
            headers: { "content-type": "application/x-compressed-tar" },
          }),
        );
      case "PUT /api/config":
        instance.config = body() as Json;
        return Promise.resolve(new Response(null, { status: 200 }));
      case "POST /api/private/profile/validate":
        try {
          JSON.parse((body() as Json)["profile"] as string);
          return Promise.resolve(new Response(null, { status: 200 }));
        } catch (error) {
          return problem("Invalid JSON", (error as Error).message);
        }
      case "POST /api/private/profile/evaluate": {
        // Like tests/mock-agama: `error "<message>"` fails, JSON-compatible input is returned.
        const profile = (body() as Json)["profile"] as string;
        const failure = /\berror\s+"([^"]*)"/.exec(profile);
        if (failure) {
          return problem(
            "Profile validation failed",
            `Jsonnet evaluation failed:\nRUNTIME ERROR: ${failure[1]}\n`,
          );
        }
        return Promise.resolve(new Response(profile, { status: 200 }));
      }
    }
    switch (url.pathname) {
      case "/api/status":
        return json(instance.status);
      case "/api/issues":
        return json(instance.issues);
      case "/api/questions":
        return json(instance.questions);
      case "/api/system":
        return json(instance.system);
      case "/api/config":
        return json(instance.config);
      default:
        return json({ title: "Not Found" }, 404);
    }
  };

  createSocket = (rawUrl: string): WebSocket => {
    const url = new URL(rawUrl);
    const socket = new FakeSocket(rawUrl);
    const instance = this.instances.get(url.origin.replace(/^wss:/, "https:"));
    const token = url.searchParams.get("token") ?? "";
    instance?.sockets.push(socket);
    if (this.autoOpen) {
      queueMicrotask(() => {
        if (instance?.up && !instance.hang && !instance.legacy && instance.validTokens.has(token)) {
          socket.open();
        } else {
          socket.fail();
        }
      });
    }
    return socket as unknown as WebSocket;
  };
}
