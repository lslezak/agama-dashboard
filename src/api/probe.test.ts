import { describe, expect, it, vi } from "vitest";
import { probe, type ProbeSession } from "./probe";

const ADDRESS = "https://agama.local";

const urlOf = (input: RequestInfo | URL) =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

type Outcome = "ok" | "notAgama" | "error" | "hang" | 401 | 500;

/**
 * A fake `fetch`: `cors` answers `/api/ping` in CORS mode, `opaque` the `no-cors` request, and
 * `auth` answers `GET /api/auth`.
 */
function fakeFetch({
  cors,
  opaque = "error",
  auth = "ok",
}: {
  cors: Outcome;
  opaque?: Outcome;
  auth?: Outcome;
}) {
  return vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input);
    const outcome = init?.mode === "no-cors" ? opaque : url.endsWith("/api/auth") ? auth : cors;
    switch (outcome) {
      case "ok":
        return Promise.resolve(Response.json({ status: "success" }));
      case "notAgama":
        return Promise.resolve(new Response("<html>hello</html>", { status: 200 }));
      case "error":
        return Promise.reject(new TypeError("Failed to fetch"));
      case "hang":
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      default:
        return Promise.resolve(Response.json({ title: "x" }, { status: outcome }));
    }
  });
}

const session = (
  ...opens: boolean[]
): ProbeSession & { openEventStream: ReturnType<typeof vi.fn> } => {
  const openEventStream = vi.fn(() => Promise.resolve(opens.shift() ?? false));
  return { token: "jwt", openEventStream };
};

describe("probe (§7.2.3)", () => {
  it("0. reports a denied local-network permission without any request", async () => {
    const fetch = fakeFetch({ cors: "ok" });
    const result = await probe(ADDRESS, {
      fetch,
      localNetworkPermission: () => Promise.resolve("denied"),
    });
    expect(result).toEqual({ state: "localNetworkDenied" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["granted", "prompt", "unsupported"] as const)(
    "ignores the permission state %s",
    async (state) => {
      const result = await probe(ADDRESS, {
        fetch: fakeFetch({ cors: "ok" }),
        localNetworkPermission: () => Promise.resolve(state),
      });
      expect(result.state).toBe("needsLogin");
    },
  );

  it("1. a CORS ping with an unexpected body → notAgama", async () => {
    expect(await probe(ADDRESS, { fetch: fakeFetch({ cors: "notAgama" }) })).toEqual({
      state: "notAgama",
      certTrusted: true,
    });
    expect((await probe(ADDRESS, { fetch: fakeFetch({ cors: 500 }) })).state).toBe("notAgama");
  });

  it("2. CORS fails but the opaque request works → corsNotEnabled", async () => {
    const fetch = fakeFetch({ cors: "error", opaque: "ok" });
    expect(await probe(ADDRESS, { fetch })).toEqual({ state: "corsNotEnabled", certTrusted: true });
    expect(fetch).toHaveBeenLastCalledWith(
      `${ADDRESS}/api/ping`,
      expect.objectContaining({ mode: "no-cors", credentials: "omit" }),
    );
  });

  it("2. both requests fail → unreachableOrUntrusted", async () => {
    expect(await probe(ADDRESS, { fetch: fakeFetch({ cors: "error" }) })).toEqual({
      state: "unreachableOrUntrusted",
      certTrusted: false,
    });
  });

  it("times out after the given time in both steps", async () => {
    const result = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "hang", opaque: "hang" }),
      timeoutMs: 10,
    });
    expect(result.state).toBe("unreachableOrUntrusted");
  });

  it("4. without a session → needsLogin", async () => {
    expect(await probe(ADDRESS, { fetch: fakeFetch({ cors: "ok" }) })).toEqual({
      state: "needsLogin",
      certTrusted: true,
    });
  });

  it("4. a rejected token → needsLogin; the socket is not opened", async () => {
    const s = session(true);
    const result = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "ok", auth: 401 }),
      session: s,
    });
    expect(result.state).toBe("needsLogin");
    expect(s.openEventStream).not.toHaveBeenCalled();
  });

  it("4. the Bearer request fails at the network level → agamaTooOld (no A1)", async () => {
    const result = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "ok", auth: "error" }),
      session: session(true),
    });
    expect(result.state).toBe("agamaTooOld");
  });

  it("4. sends the token as a Bearer header", async () => {
    const fetch = fakeFetch({ cors: "ok" });
    await probe(ADDRESS, { fetch, session: session(true) });
    const [, init] = fetch.mock.calls.find(([url]) => urlOf(url).endsWith("/api/auth")) ?? [];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer jwt");
  });

  it("5. the event stream opens → connected", async () => {
    const s = session(true);
    expect(await probe(ADDRESS, { fetch: fakeFetch({ cors: "ok" }), session: s })).toEqual({
      state: "connected",
      certTrusted: true,
    });
    expect(s.openEventStream).toHaveBeenCalledTimes(1);
  });

  it("5. retries the event stream once", async () => {
    const s = session(false, true);
    const result = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "ok" }),
      session: s,
      socketRetryDelayMs: 1,
    });
    expect(result.state).toBe("connected");
    expect(s.openEventStream).toHaveBeenCalledTimes(2);
  });

  it("5. REST accepts the token but the WebSocket does not, twice → agamaTooOld (no A2)", async () => {
    const s = session(false, false);
    const result = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "ok" }),
      session: s,
      socketRetryDelayMs: 1,
    });
    expect(result.state).toBe("agamaTooOld");
    expect(s.openEventStream).toHaveBeenCalledTimes(2);
  });

  it("other token check failures → needsLogin; a timeout → unreachableOrUntrusted", async () => {
    expect(
      (
        await probe(ADDRESS, {
          fetch: fakeFetch({ cors: "ok", auth: 500 }),
          session: session(true),
        })
      ).state,
    ).toBe("needsLogin");
    const hung = await probe(ADDRESS, {
      fetch: fakeFetch({ cors: "ok", auth: "hang" }),
      session: session(true),
      timeoutMs: 10,
    });
    expect(hung.state).toBe("unreachableOrUntrusted");
  });
});
