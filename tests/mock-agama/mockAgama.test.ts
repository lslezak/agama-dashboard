import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { A1_ALLOWED_HEADERS } from "./cors.ts";
import { createToken } from "./jwt.ts";
import { MockAgama, type MockAgamaOptions } from "./mockAgama.ts";
import type { AgamaEvent, Status } from "./types.ts";

// The mock uses a fresh self-signed certificate; tests talk to it with certificate checks off.
process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";

let mock: MockAgama;

async function startMock(options: MockAgamaOptions = {}): Promise<MockAgama> {
  mock = new MockAgama({ timeScale: 0.001, ...options });
  await mock.start();
  return mock;
}

afterEach(async () => {
  await mock?.stop();
});

async function login(password = "agama"): Promise<string> {
  const response = await fetch(`${mock.url}/api/auth`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

function api(path: string, token?: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (init.body) headers.set("content-type", "application/json");
  return fetch(`${mock.url}${path}`, { ...init, headers });
}

async function getJson<T>(path: string, token: string): Promise<T> {
  const response = await api(path, token);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

/** Opens the event stream; resolves with the socket and a live list of received events. */
function openEvents(query = "", headers: Record<string, string> = {}) {
  const url = `${mock.url.replace("https", "wss")}/api/ws${query}`;
  const socket = new WebSocket(url, { rejectUnauthorized: false, headers });
  const events: AgamaEvent[] = [];
  socket.on("message", (data: Buffer) =>
    events.push(JSON.parse(data.toString("utf8")) as AgamaEvent),
  );
  const opened = new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    socket.once("error", reject);
  });
  return { socket, events, opened };
}

async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("REST API", () => {
  beforeEach(async () => {
    await startMock();
  });

  it("answers /api/ping without authentication", async () => {
    const response = await api("/api/ping");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "success" });
    expect(response.headers.get("x-api-version")).toBe("2");
  });

  it("issues a JWT with exp and client_id and sets the agamaToken cookie", async () => {
    const response = await api("/api/auth", undefined, {
      method: "POST",
      body: JSON.stringify({ password: "agama" }),
    });
    const { token } = (await response.json()) as { token: string };
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as {
      exp: number;
      client_id: string;
    };
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000 + 23 * 3600);
    expect(claims.client_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers.get("set-cookie")).toBe(`agamaToken=${token}; HttpOnly`);
  });

  it("rejects a wrong password with Agama's Problem Details", async () => {
    const response = await api("/api/auth", undefined, {
      method: "POST",
      body: JSON.stringify({ password: "wrong" }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await response.json()).toEqual({
      type: "tag:agama.opensuse.org,2026:problems/unauthorized",
      title: "Unauthorized",
      detail: "Authentication failed: Auth_Err (7)",
    });
  });

  it("requires a valid token on protected endpoints", async () => {
    const missing = await api("/api/status");
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { detail: string }).detail).toBe(
      "Authentication token is missing",
    );

    const token = await login();
    const tampered = await api("/api/status", `${token.slice(0, -2)}xx`);
    expect(tampered.status).toBe(401);

    const foreign = createToken("another-instance-secret", 3600);
    expect((await api("/api/status", foreign)).status).toBe(401);

    expect((await api("/api/status", token)).status).toBe(200);
    expect((await api("/api/auth", token)).status).toBe(200);
  });

  it("logs in with the agamaToken cookie, like the Agama web UI", async () => {
    const response = await api("/api/auth", undefined, {
      method: "POST",
      body: JSON.stringify({ password: "agama" }),
    });
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toMatch(/^agamaToken=./);
    const check = await api("/api/auth", undefined, { headers: { cookie } });
    expect(check.status).toBe(200);
    expect(await check.text()).toBe("");
    expect((await api("/api/status", undefined, { headers: { cookie } })).status).toBe(200);
  });

  it("treats every request as logged in with noAuth", async () => {
    await mock.stop();
    await startMock({ noAuth: true });
    const check = await api("/api/auth");
    expect(check.status).toBe(200);
    expect(await check.text()).toBe("");
    expect((await api("/api/status")).status).toBe(200);
    const events = openEvents();
    await events.opened;
    events.socket.close();
  });

  it("rejects an expired token", async () => {
    await mock.stop();
    await startMock({ tokenTtlSeconds: 1 });
    const token = await login();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const response = await api("/api/status", token);
    expect(response.status).toBe(401);
    expect(((await response.json()) as { detail: string }).detail).toBe(
      "Invalid authentication token: ExpiredSignature",
    );
  });

  it("does not accept ?token= on REST endpoints (A2 is WebSocket only)", async () => {
    const token = await login();
    expect((await api(`/api/status?token=${token}`)).status).toBe(401);
  });

  it("serves the recorded initial state", async () => {
    const token = await login();
    expect(await getJson("/api/status", token)).toEqual({
      stage: "configuring",
      tasks: [],
      progresses: [],
    });
    const issues = await getJson<{ class: string }[]>("/api/issues", token);
    expect(issues.map((issue) => issue.class).sort()).toEqual(["noAuth", "noProduct"]);
    const system = await getJson<{ hardware: { memory: number }; storage: unknown }>(
      "/api/system",
      token,
    );
    expect(system.hardware.memory).toBe(4294967296);
    // Storage is probed only after a product is selected.
    expect(system.storage).toBeUndefined();
    expect(await getJson("/api/extended_config", token)).not.toHaveProperty("product");
  });

  it("answers 404 for /api/proposal while there is no proposal", async () => {
    const token = await login();
    mock.setState({ proposal: null });
    expect((await api("/api/proposal", token)).status).toBe(404);
  });

  it("validates profiles like Agama", async () => {
    const token = await login();
    const validate = (profile: string) =>
      api("/api/private/profile/validate", token, {
        method: "POST",
        body: JSON.stringify({ profile }),
      });

    expect((await validate("{}")).status).toBe(200);

    const schema = await validate('{"product":{"id":5}}');
    expect(schema.status).toBe(400);
    expect(await schema.json()).toMatchObject({
      type: "tag:agama.opensuse.org,2026:problems/schema-validation-failed",
      errors: ['5 is not of type "string". /product/id'],
    });

    const invalid = await validate("{nope");
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { type: string }).type).toBe(
      "tag:agama.opensuse.org,2026:problems/invalid-json",
    );
  });

  it("evaluates JSON-compatible Jsonnet and reports Jsonnet errors", async () => {
    const token = await login();
    const evaluate = (profile: string) =>
      api("/api/private/profile/evaluate", token, {
        method: "POST",
        body: JSON.stringify({ profile }),
      });

    const ok = await evaluate('{"a": 2}');
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('{\n   "a": 2\n}\n');

    const failed = await evaluate('{ a: error "boom" }');
    expect(failed.status).toBe(400);
    expect(((await failed.json()) as { detail: string }).detail).toContain("RUNTIME ERROR: boom");
  });

  it("hands the token over to the web UI via /login?token=", async () => {
    const token = await login();
    const response = await api(`/login?token=${token}`, undefined, { redirect: "manual" });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.get("set-cookie")).toBe(`agamaToken=${token}; HttpOnly`);

    const page = await fetch(`${mock.url}/`, { headers: { cookie: `agamaToken=${token}` } });
    expect(await page.text()).toContain("logged in");
  });

  it("serves a null storage model until a product is selected", async () => {
    const token = await login();
    expect(await getJson("/api/private/storage_model", token)).toBeNull();
    expect((await api("/api/private/storage_model")).status).toBe(401);

    mock.setState({ preset: "product" });
    const model = await getJson<{ drives: { name: string }[] }>(
      "/api/private/storage_model",
      token,
    );
    expect(model.drives[0]?.name).toBe("/dev/sda");
  });

  it("serves the logs as a gzip download", async () => {
    const token = await login();
    const response = await api("/api/private/download_logs", token);
    expect(response.headers.get("content-type")).toBe("application/gzip");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  });
});

describe("CORS", () => {
  const preflight = (headers = "authorization") =>
    fetch(`${mock.url}/api/status`, {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:4173",
        "access-control-request-method": "GET",
        "access-control-request-headers": headers,
      },
    });

  it("answers preflights with A1's explicit header list", async () => {
    await startMock({ cors: "http://localhost:4173" });
    const response = await preflight("authorization,x-foo");
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:4173");
    expect(response.headers.get("access-control-allow-headers")).toBe(A1_ALLOWED_HEADERS);
    expect(response.headers.get("access-control-allow-methods")).toBe("*");
  });

  it("sends the wildcard header list in legacy mode", async () => {
    await startMock({ cors: "*", legacy: true });
    const response = await preflight();
    expect(response.headers.get("access-control-allow-headers")).toBe("*");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("sends no CORS headers without inst.cors", async () => {
    await startMock({ cors: null });
    const response = await fetch(`${mock.url}/api/ping`, { headers: { origin: "http://x" } });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("event WebSocket", () => {
  it("accepts ?token= (A2) and rejects missing or invalid tokens with 401", async () => {
    await startMock();
    const token = await login();
    const ok = openEvents(`?token=${token}`);
    await ok.opened;
    ok.socket.close();

    await expect(openEvents().opened).rejects.toThrow("HTTP 401");
    await expect(openEvents("?token=abc.def.ghi").opened).rejects.toThrow("HTTP 401");
  });

  it("accepts only the Bearer header in legacy mode", async () => {
    await startMock({ legacy: true });
    const token = await login();
    await expect(openEvents(`?token=${token}`).opened).rejects.toThrow("HTTP 401");
    const bearer = openEvents("", { authorization: `Bearer ${token}` });
    await bearer.opened;
    bearer.socket.close();
  });

  it("keeps a socket open after its token expires (checked only at the handshake)", async () => {
    // `exp` is in whole seconds (like Agama), so a 1 s token may expire at once: 2 s leave at
    // least 1 s for the handshake.
    await startMock({ tokenTtlSeconds: 2 });
    const token = await login();
    const stream = openEvents(`?token=${token}`);
    await stream.opened;
    await waitFor(async () => (await api("/api/status", token)).status === 401, 3000);
    mock.setState({ status: { stage: "installing" } });
    await waitFor(() => stream.events.length > 0);
    expect(stream.events).toContainEqual({ type: "StageChanged", stage: "installing" });
    stream.socket.close();
  });

  it("derives Agama events from state changes", async () => {
    await startMock();
    const token = await login();
    const stream = openEvents(`?token=${token}`);
    await stream.opened;

    mock.setState({ issues: [] });
    await waitFor(() => stream.events.length >= 2);
    expect(stream.events.map((e) => e.type)).toEqual(["IssuesChanged", "IssuesChanged"]);
    stream.socket.close();
  });

  it("drops sockets without a close frame (close code 1006)", async () => {
    await startMock();
    const token = await login();
    const stream = openEvents(`?token=${token}`);
    await stream.opened;
    const closed = new Promise<number>((resolve) => stream.socket.once("close", resolve));
    mock.dropSockets();
    expect(await closed).toBe(1006);
  });
});

describe("terminal WebSocket (agama-server terminal/web.rs)", () => {
  /** Opens the terminal; resolves with the socket, the output so far and the control messages */
  function openTerminal(token: string) {
    const url = `${mock.url.replace("https", "wss")}/api/terminal/ws?token=${token}`;
    const socket = new WebSocket(url, { rejectUnauthorized: false });
    const state = { output: "", control: [] as unknown[], closed: false };
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary) state.output += data.toString("utf8");
      else state.control.push(JSON.parse(data.toString("utf8")));
    });
    socket.on("close", () => (state.closed = true));
    const opened = new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("unexpected-response", (_req, res) =>
        reject(new Error(`HTTP ${res.statusCode}`)),
      );
      socket.once("error", reject);
    });
    const type = (text: string) => socket.send(Buffer.from(text), { binary: true });
    return { socket, state, opened, type };
  }

  it("runs the fake shell: resize, commands, exit", async () => {
    await startMock();
    const token = await login();
    const terminal = openTerminal(token);
    await terminal.opened;
    await waitFor(() => terminal.state.output.endsWith("mock:~ # "));
    terminal.socket.send(JSON.stringify({ type: "resize", cols: 132, rows: 43 }));
    terminal.type("stty size\r");
    await waitFor(() => terminal.state.output.includes("43 132\r\n"));
    terminal.type("exit 3\r");
    await waitFor(() => terminal.state.closed);
    expect(terminal.state.control).toEqual([{ type: "exit", code: 3 }]);
  });

  it("reports a kill, and needs a token", async () => {
    await startMock();
    await expect(openTerminal("").opened).rejects.toThrow("HTTP 401");
    const terminal = openTerminal(await login());
    await terminal.opened;
    terminal.type("kill\r");
    await waitFor(() => terminal.state.closed);
    expect(terminal.state.control).toEqual([{ type: "killed", signal: 9 }]);
  });

  it("answers a plain GET with 400 like axum, and 404 in an older Agama", async () => {
    await startMock();
    expect((await api("/api/terminal/ws", await login())).status).toBe(400);
    await mock.stop();
    await startMock({ legacy: true });
    expect((await api("/api/terminal/ws", await login())).status).toBe(404);
    await expect(openTerminal(await login()).opened).rejects.toThrow();
  });
});

describe("recorded flows", () => {
  it("replays the configuration burst and reaches the ready state", async () => {
    await startMock();
    const token = await login();
    const stream = openEvents(`?token=${token}`);
    await stream.opened;
    const patch = (update: object) =>
      api("/api/config", token, { method: "PATCH", body: JSON.stringify({ update }) });

    expect((await patch({ product: { id: "Tumbleweed" } })).status).toBe(200);
    await waitFor(async () => (await getJson<Status>("/api/status", token)).tasks.length === 0);
    const issues = await getJson<{ class: string }[]>("/api/issues", token);
    expect(issues.map((issue) => issue.class)).toEqual(["noAuth"]);
    expect(stream.events.some((e) => e.type === "ProposalChanged")).toBe(true);
    expect(await getJson("/api/system", token)).toHaveProperty("storage.devices");
    expect(await getJson("/api/extended_config", token)).toHaveProperty("product.id", "Tumbleweed");
    expect(await getJson("/api/private/storage_model", token)).toHaveProperty("drives");
    // The recorded LUKS question is left out by default.
    expect(stream.events.some((e) => e.type === "QuestionAdded")).toBe(false);

    expect((await patch({ root: { password: "secret" } })).status).toBe(200);
    await waitFor(async () => (await getJson<unknown[]>("/api/issues", token)).length === 0);
    const proposal = await getJson<{ storage: { actions: { delete: boolean }[] } }>(
      "/api/proposal",
      token,
    );
    expect(proposal.storage.actions.filter((action) => action.delete)).toHaveLength(3);
    stream.socket.close();
  });

  it("installs, finishes and goes down after a reboot", async () => {
    await startMock({ preset: "ready", timeScale: 0.0005 });
    const token = await login();
    const stream = openEvents(`?token=${token}`);
    await stream.opened;

    const install = await api("/api/action", token, {
      method: "POST",
      body: JSON.stringify({ install: null }),
    });
    expect(install.status).toBe(200);
    await waitFor(() =>
      stream.events.some((e) => e.type === "StageChanged" && e["stage"] === "finished"),
    );
    expect((await getJson<Status>("/api/status", token)).stage).toBe("finished");
    const progressEvents = stream.events.filter((e) => e.type === "ProgressChanged").length;
    expect(progressEvents).toBeGreaterThan(1700);

    const closed = new Promise<number>((resolve) => stream.socket.once("close", resolve));
    const reboot = await api("/api/action", token, {
      method: "POST",
      body: JSON.stringify({ finish: "reboot" }),
    });
    expect(reboot.status).toBe(200);
    expect(await closed).toBe(1006);
    await expect(api("/api/ping")).rejects.toThrow();
  });

  it("refuses to install while there are issues", async () => {
    await startMock();
    const token = await login();
    const response = await api("/api/action", token, {
      method: "POST",
      body: JSON.stringify({ install: null }),
    });
    expect(response.status).toBe(422);
  });
});

describe("questions", () => {
  it("keeps answered questions listed until they are deleted", async () => {
    await startMock();
    const token = await login();
    const id = mock.addQuestion({ class: "storage.luks_activation", text: "Encrypted device" });
    mock.answerQuestion(id, { action: "skip" });
    const listed = await getJson<{ id: number; answer?: unknown }[]>("/api/questions", token);
    expect(listed).toEqual([expect.objectContaining({ id, answer: { action: "skip" } })]);
    mock.deleteQuestion(id);
    expect(await getJson("/api/questions", token)).toEqual([]);
  });
});

describe("modes and control API", () => {
  it("hangs requests in hang mode while the control API still answers", async () => {
    await startMock();
    await fetch(`${mock.url}/__control/mode`, { method: "POST", body: '{"mode":"hang"}' });
    const ping = api("/api/ping", undefined, { signal: AbortSignal.timeout(300) });
    await expect(ping).rejects.toThrow();
    const info = (await (await fetch(`${mock.url}/__control/info`)).json()) as { mode: string };
    expect(info.mode).toBe("hang");
  });

  it("sets state and logs requests through the control API", async () => {
    await startMock();
    const token = await login();
    const response = await fetch(`${mock.url}/__control/state`, {
      method: "POST",
      body: JSON.stringify({ preset: "finished" }),
    });
    const { events } = (await response.json()) as { events: AgamaEvent[] };
    expect(events).toContainEqual({ type: "StageChanged", stage: "finished" });
    expect((await getJson<Status>("/api/status", token)).stage).toBe("finished");

    const log = (await (await fetch(`${mock.url}/__control/requests`)).json()) as {
      path: string;
    }[];
    expect(log.map((entry) => entry.path)).toContain("/api/status");
  });

  it("runs scenarios", async () => {
    await startMock();
    const token = await login();
    mock.runScenario({
      steps: [
        { afterMs: 10, state: { status: { stage: "installing" } } },
        { afterMs: 10, preset: "finished" },
      ],
    });
    await waitFor(async () => (await getJson<Status>("/api/status", token)).stage === "finished");
  });
});
