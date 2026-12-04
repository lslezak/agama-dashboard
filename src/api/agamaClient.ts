/**
 * HTTP client for one Agama instance (SPECIFICATION.md §5.3, §5.4): Bearer authentication,
 * timeouts and Problem Details.
 */
import {
  isIssueList,
  isJsonObject,
  isQuestionList,
  isStatus,
  isSystemInfo,
  type FinishAction,
  type JsonObject,
  type LoadMode,
} from "./types";

/** RFC 9457 Problem Details, as Agama sends them (§2.1). */
export interface Problem {
  type?: string;
  title?: string;
  detail?: string;
  status?: number;
  errors?: string[];
}

export type ApiErrorKind = "network" | "timeout" | "http" | "unexpected";

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
    readonly problem?: Problem,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000;
/** For `profile/evaluate`, `PUT`/`PATCH /api/config` and `action` (§5.4) */
export const LONG_TIMEOUT_MS = 60_000;

/**
 * The only request headers the dashboard sets. Agama with A1 allows exactly these in CORS
 * preflights; any other custom header fails with a network error (§2.3).
 */
export const ALLOWED_REQUEST_HEADERS = ["authorization", "content-type", "accept-language"];

export interface RequestOptions {
  body?: unknown;
  timeoutMs?: number;
  /** Send the Bearer token (default true) */
  auth?: boolean;
}

export interface AgamaClientOptions {
  fetch?: typeof fetch;
  /** The browser language, so Agama translates step and issue texts (§8.4) */
  language?: () => string;
}

function parseProblem(value: unknown): Problem | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const text = (key: string) => (typeof v[key] === "string" ? v[key] : undefined);
  const problem: Problem = {};
  const type = text("type");
  const title = text("title");
  const detail = text("detail");
  if (type !== undefined) problem.type = type;
  if (title !== undefined) problem.title = title;
  if (detail !== undefined) problem.detail = detail;
  if (typeof v["status"] === "number") problem.status = v["status"];
  if (Array.isArray(v["errors"])) problem.errors = v["errors"].map(String);
  return problem;
}

export class AgamaClient {
  private readonly fetchImpl: typeof fetch;
  private readonly language: () => string;

  constructor(
    readonly baseUrl: string,
    private readonly getToken: () => string | undefined,
    options: AgamaClientOptions = {},
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.language = options.language ?? (() => navigator.language);
  }

  /** Sends a request; network failures and timeouts become an {@link ApiError}. */
  async request(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const { body, timeoutMs = DEFAULT_TIMEOUT_MS, auth = true } = options;
    const headers: Record<string, string> = { "Accept-Language": this.language() };
    const token = auth ? this.getToken() : undefined;
    if (token !== undefined) headers["Authorization"] = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        mode: "cors",
        credentials: "omit",
        signal: controller.signal,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw timedOut
        ? new ApiError("timeout", `No response from instance within ${timeoutMs / 1000} s`)
        : new ApiError("network", "Network error");
    } finally {
      clearTimeout(timer);
    }
  }

  /** Throws an {@link ApiError} with the Problem Details of a non-2xx response. */
  async ensureOk(response: Response): Promise<Response> {
    if (response.ok) return response;
    let problem: Problem | undefined;
    try {
      problem = parseProblem(await response.json());
    } catch {
      problem = undefined;
    }
    throw new ApiError(
      "http",
      problem?.title ?? `HTTP ${response.status}`,
      response.status,
      problem,
    );
  }

  /** `GET /api/ping` (no authentication): true if the body is Agama's `{"status":"success"}`. */
  async ping(timeoutMs?: number): Promise<boolean> {
    const response = await this.request("GET", "/api/ping", {
      auth: false,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
    if (!response.ok) return false;
    try {
      const body = (await response.json()) as unknown;
      return (
        typeof body === "object" &&
        body !== null &&
        (body as Record<string, unknown>)["status"] === "success"
      );
    } catch {
      return false;
    }
  }

  /** A JSON response checked by a runtime guard (§7.4.1). */
  async getJson<T>(path: string, guard: (value: unknown) => value is T): Promise<T> {
    const response = await this.ensureOk(await this.request("GET", path));
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    if (!guard(body)) throw new ApiError("unexpected", "Unexpected response from instance");
    return body;
  }

  getStatus = () => this.getJson("/api/status", isStatus);
  getIssues = () => this.getJson("/api/issues", isIssueList);
  getQuestions = () => this.getJson("/api/questions", isQuestionList);
  getSystem = () => this.getJson("/api/system", isSystemInfo);
  /** `GET /api/config`: the user configuration, as a profile would set it (§7.8.2) */
  getConfig = () => this.getJson("/api/config", isJsonObject);

  /**
   * `POST /api/private/profile/evaluate`: evaluates Jsonnet **on the instance**, with its
   * `hw.libsonnet` (§2.1). Returns the JSON text; a Jsonnet error is an {@link ApiError} (400)
   * whose `problem.detail` holds the message.
   */
  async evaluateProfile(jsonnet: string): Promise<string> {
    const response = await this.ensureOk(
      await this.request("POST", "/api/private/profile/evaluate", {
        body: { profile: jsonnet },
        timeoutMs: LONG_TIMEOUT_MS,
      }),
    );
    return response.text();
  }

  /**
   * `POST /api/private/profile/validate`: validates JSON text against the instance's own schema.
   * Invalid profiles are an {@link ApiError} (400) with the messages in `problem.errors`.
   */
  async validateProfile(json: string): Promise<void> {
    await this.ensureOk(
      await this.request("POST", "/api/private/profile/validate", { body: { profile: json } }),
    );
  }

  /** `GET /api/proposal`, or undefined while there is none (`404`, §2.1) */
  async getProposal(): Promise<JsonObject | undefined> {
    const response = await this.request("GET", "/api/proposal");
    if (response.status === 404) return undefined;
    await this.ensureOk(response);
    const body: unknown = await response.json().catch(() => undefined);
    if (!isJsonObject(body)) throw new ApiError("unexpected", "Unexpected response from instance");
    return body;
  }

  /** `POST /api/action {"install": null}` starts the installation (§7.7.1). */
  async install(): Promise<void> {
    await this.ensureOk(await this.request("POST", "/api/action", { body: { install: null } }));
  }

  /** `POST /api/action {"finish": …}` reboots, powers off or halts after installing (§7.7.2). */
  async finish(action: FinishAction): Promise<void> {
    await this.ensureOk(await this.request("POST", "/api/action", { body: { finish: action } }));
  }

  /**
   * `GET /api/private/download_logs`: a tar.gz archive. Agama labels it `content-encoding: tar.gz`,
   * which browsers pass through unchanged; its file name is not readable through CORS.
   */
  async downloadLogs(): Promise<Blob> {
    const response = await this.ensureOk(
      await this.request("GET", "/api/private/download_logs", { timeoutMs: LONG_TIMEOUT_MS }),
    );
    return response.blob();
  }

  /**
   * Whether the instance offers the terminal (§7.11): `GET /api/terminal/ws` without the WebSocket
   * upgrade answers 400 where it exists, 404 in older Agama versions. Network errors are thrown.
   */
  async hasTerminal(): Promise<boolean> {
    const response = await this.request("GET", "/api/terminal/ws");
    return response.status !== 404;
  }

  /**
   * Loads a configuration (SPECIFICATION.md §7.8.5, step 4.5): `PATCH /api/config {"update": …}`
   * merges it, like `agama config load`; `PUT /api/config` replaces the whole configuration.
   */
  async loadConfig(config: JsonObject, mode: LoadMode): Promise<void> {
    await this.ensureOk(
      mode === "merge"
        ? await this.request("PATCH", "/api/config", {
            body: { update: config },
            timeoutMs: LONG_TIMEOUT_MS,
          })
        : await this.request("PUT", "/api/config", { body: config, timeoutMs: LONG_TIMEOUT_MS }),
    );
  }

  /**
   * `POST /api/auth`: returns the token. A wrong password is an {@link ApiError} with status 401.
   * The password is only put in the request body (§9.2).
   */
  async login(password: string): Promise<string> {
    const response = await this.ensureOk(
      await this.request("POST", "/api/auth", { body: { password }, auth: false }),
    );
    const body = (await response.json().catch(() => undefined)) as unknown;
    const token =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)["token"]
        : undefined;
    if (typeof token !== "string")
      throw new ApiError("unexpected", "Unexpected response from instance");
    return token;
  }

  /** `DELETE /api/auth`, best effort: it only clears Agama's cookie (§2.1). */
  async logout(): Promise<void> {
    try {
      await this.request("DELETE", "/api/auth");
    } catch {
      // The token simply expires.
    }
  }

  /** `GET /api/auth` with the Bearer token: whether the token is still valid. */
  async checkAuth(timeoutMs?: number): Promise<boolean> {
    const response = await this.request(
      "GET",
      "/api/auth",
      timeoutMs === undefined ? {} : { timeoutMs },
    );
    if (response.status === 401) return false;
    await this.ensureOk(response);
    return true;
  }
}
