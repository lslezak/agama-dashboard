import { describe, expect, it, vi } from "vitest";
import { AgamaClient, ALLOWED_REQUEST_HEADERS, ApiError } from "./agamaClient";

function client(response: () => Promise<Response>, token?: string) {
  const fetch = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => response());
  return {
    fetch,
    client: new AgamaClient("https://agama.local", () => token, { fetch, language: () => "cs-CZ" }),
  };
}

const headerNames = (init: RequestInit | undefined) => [...new Headers(init?.headers).keys()];

describe("AgamaClient", () => {
  it.each([
    [400, true],
    [401, true],
    [404, false],
  ])("tells whether the instance has the terminal: %s → %s", async (status, expected) => {
    const { client: c, fetch } = client(() => Promise.resolve(new Response(null, { status })), "t");
    expect(await c.hasTerminal()).toBe(expected);
    expect(fetch.mock.calls[0]?.[0]).toBe("https://agama.local/api/terminal/ws");
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer t");
  });

  it("sends only headers on A1's allow-list (§5.4)", async () => {
    const { fetch, client: c } = client(() => Promise.resolve(Response.json({})), "jwt");
    await c.request("POST", "/api/config", { body: { update: {} } });
    await c.request("GET", "/api/status");
    await c.ping();
    for (const [, init] of fetch.mock.calls) {
      for (const name of headerNames(init)) expect(ALLOWED_REQUEST_HEADERS).toContain(name);
      expect(init).toMatchObject({ mode: "cors", credentials: "omit" });
    }
    const [, post] = fetch.mock.calls[0] ?? [];
    expect(new Headers(post?.headers).get("authorization")).toBe("Bearer jwt");
    expect(new Headers(post?.headers).get("content-type")).toBe("application/json");
    expect(new Headers(post?.headers).get("accept-language")).toBe("cs-CZ");
    expect(post?.body).toBe('{"update":{}}');
  });

  it("loads a configuration by merging or replacing it (§7.8.5)", async () => {
    const { fetch, client: c } = client(() => Promise.resolve(new Response(null)), "jwt");
    await c.loadConfig({ product: { id: "Tumbleweed" } }, "merge");
    await c.loadConfig({ product: { id: "MicroOS" } }, "replace");
    const calls = fetch.mock.calls.map(([url, init]) => [url, init?.method, init?.body]);
    expect(calls).toEqual([
      ["https://agama.local/api/config", "PATCH", '{"update":{"product":{"id":"Tumbleweed"}}}'],
      ["https://agama.local/api/config", "PUT", '{"product":{"id":"MicroOS"}}'],
    ]);
  });

  it("sends install and finish actions, and reads the proposal (§7.7)", async () => {
    const { fetch, client: c } = client(() => Promise.resolve(new Response(null)), "jwt");
    await c.install();
    await c.finish("poweroff");
    expect(fetch.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"install":null}',
      '{"finish":"poweroff"}',
    ]);

    const missing = client(() => Promise.resolve(new Response(null, { status: 404 })));
    await expect(missing.client.getProposal()).resolves.toBeUndefined();
    const proposal = client(() => Promise.resolve(Response.json({ storage: { actions: [] } })));
    await expect(proposal.client.getProposal()).resolves.toEqual({ storage: { actions: [] } });
    const invalid = client(() => Promise.resolve(Response.json([1])));
    await expect(invalid.client.getProposal()).rejects.toMatchObject({ kind: "unexpected" });
    const failing = client(() =>
      Promise.resolve(Response.json({ title: "Boom" }, { status: 500 })),
    );
    await expect(failing.client.getProposal()).rejects.toMatchObject({ status: 500 });
  });

  it("does not send the token on unauthenticated requests", async () => {
    const { fetch, client: c } = client(
      () => Promise.resolve(Response.json({ status: "success" })),
      "jwt",
    );
    expect(await c.ping()).toBe(true);
    expect(headerNames(fetch.mock.calls[0]?.[1])).not.toContain("authorization");
  });

  it("recognises Agama's ping answer only", async () => {
    expect(
      await client(() => Promise.resolve(Response.json({ status: "error" }))).client.ping(),
    ).toBe(false);
    expect(await client(() => Promise.resolve(new Response("not json"))).client.ping()).toBe(false);
    expect(
      await client(() => Promise.resolve(new Response("", { status: 404 }))).client.ping(),
    ).toBe(false);
  });

  it("maps network failures and timeouts", async () => {
    await expect(
      client(() => Promise.reject(new TypeError("x"))).client.ping(),
    ).rejects.toMatchObject({
      kind: "network",
    });
    const hanging = new AgamaClient("https://x", () => undefined, {
      fetch: (_input, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
      language: () => "en",
    });
    await expect(hanging.ping(5)).rejects.toMatchObject({
      kind: "timeout",
      message: "No response from instance within 0.005 s",
    });
  });

  it("checks the token: 200 valid, 401 invalid, other errors with Problem Details", async () => {
    expect(
      await client(
        () => Promise.resolve(new Response("", { status: 200 })),
        "t",
      ).client.checkAuth(),
    ).toBe(true);
    expect(
      await client(
        () => Promise.resolve(new Response("", { status: 401 })),
        "t",
      ).client.checkAuth(),
    ).toBe(false);
    const problem = {
      type: "tag:x",
      title: "Internal error",
      detail: "boom",
      status: 500,
      errors: ["a", 1],
    };
    const error = await client(() => Promise.resolve(Response.json(problem, { status: 500 })), "t")
      .client.checkAuth()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: "http",
      status: 500,
      message: "Internal error",
      problem: {
        type: "tag:x",
        title: "Internal error",
        detail: "boom",
        status: 500,
        errors: ["a", "1"],
      },
    });
    const plain = await client(() => Promise.resolve(new Response("oops", { status: 502 })), "t")
      .client.checkAuth()
      .catch((e: unknown) => e);
    expect(plain).toMatchObject({ kind: "http", status: 502, message: "HTTP 502" });
  });
});
