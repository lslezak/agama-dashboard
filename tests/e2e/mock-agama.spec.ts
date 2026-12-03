import { expect, test, type Page } from "@playwright/test";
import { control, MOCKS } from "./mocks.ts";

/**
 * The mock Agama must behave like the real one towards browsers (SPECIFICATION.md §13.3, §13.4):
 * these are the A1/A2 checks that were run against a live instance on 2026-12-03, now run from the
 * dashboard's origin against the mock, in Chromium and Firefox.
 */

/** Result of a fetch run inside the page: status, or the network error the browser reported. */
type FetchResult = { status: number; body: string } | { error: string };

function pageFetch(page: Page, url: string, init: RequestInit = {}): Promise<FetchResult> {
  return page.evaluate(
    async ({ url, init }) => {
      try {
        const response = await fetch(url, init);
        return { status: response.status, body: await response.text() };
      } catch (error) {
        return { error: String(error) };
      }
    },
    { url, init },
  );
}

async function pageLogin(page: Page, mock: string): Promise<string> {
  const result = await pageFetch(page, `${mock}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "agama" }),
  });
  expect(result).toMatchObject({ status: 200 });
  return (JSON.parse((result as { body: string }).body) as { token: string }).token;
}

/**
 * Opens a WebSocket in the page; resolves when it opens or fails. Kept open in window.__ws; its
 * messages are collected in window.__events and its close code in window.__closeCode, from the
 * start, so no event can fire before a test attaches a listener.
 */
function pageOpenSocket(page: Page, url: string): Promise<"open" | "failed"> {
  return page.evaluate(
    (url) =>
      new Promise<"open" | "failed">((resolve) => {
        const socket = new WebSocket(url);
        const events: unknown[] = [];
        Object.assign(window, { __ws: socket, __events: events, __closeCode: null });
        socket.onclose = (event) => Object.assign(window, { __closeCode: event.code });
        socket.onmessage = (message) => events.push(JSON.parse(String(message.data)));
        socket.onopen = () => resolve("open");
        socket.onerror = () => resolve("failed");
      }),
    url,
  );
}

const pageCloseCode = (page: Page) =>
  page.evaluate(() => (window as unknown as { __closeCode: number | null }).__closeCode);

const pageEvents = (page: Page) =>
  page.evaluate(() => (window as unknown as { __events: { type: string }[] }).__events);

test.beforeEach(async ({ page, request }) => {
  for (const mock of [MOCKS.current, MOCKS.legacy]) await control(request, mock, "reset");
  await page.goto("./");
});

test.describe("A1 + A2 instance with the exact dashboard origin", () => {
  test("allows login and authenticated requests", async ({ page }) => {
    const token = await pageLogin(page, MOCKS.current);
    const auth = { Authorization: `Bearer ${token}` };

    expect(await pageFetch(page, `${MOCKS.current}/api/status`, { headers: auth })).toMatchObject({
      status: 200,
    });
    const validate = await pageFetch(page, `${MOCKS.current}/api/private/profile/validate`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "Accept-Language": "cs-CZ, x-test" },
      body: JSON.stringify({ profile: "{}" }),
    });
    expect(validate).toMatchObject({ status: 200 });
  });

  test("blocks headers that are not on A1's list", async ({ page }) => {
    const token = await pageLogin(page, MOCKS.current);
    const result = await pageFetch(page, `${MOCKS.current}/api/status`, {
      headers: { Authorization: `Bearer ${token}`, "X-Foo": "1" },
    });
    expect(result).toHaveProperty("error");
  });

  test("does not send the agamaToken cookie cross-site", async ({ page }) => {
    await pageLogin(page, MOCKS.current);
    const result = await pageFetch(page, `${MOCKS.current}/api/status`, { credentials: "include" });
    // Rejected by the browser (no Allow-Credentials) or by the server (no cookie sent).
    expect("error" in result || result.status === 401).toBe(true);
  });

  test("streams events over wss://…/api/ws?token=", async ({ page, request }) => {
    const token = await pageLogin(page, MOCKS.current);
    const wsBase = `${MOCKS.current.replace("https", "wss")}/api/ws`;

    expect(await pageOpenSocket(page, wsBase)).toBe("failed");
    expect(await pageOpenSocket(page, `${wsBase}?token=${token.slice(0, -2)}xx`)).toBe("failed");
    expect(await pageOpenSocket(page, `${wsBase}?token=${token}`)).toBe("open");

    await control(request, MOCKS.current, "state", { status: { stage: "installing" } });
    await expect
      .poll(() => pageEvents(page))
      .toContainEqual({
        type: "StageChanged",
        stage: "installing",
      });
  });

  test("reports a dropped socket as close code 1006", async ({ page, request }) => {
    const token = await pageLogin(page, MOCKS.current);
    const wsUrl = `${MOCKS.current.replace("https", "wss")}/api/ws?token=${token}`;
    expect(await pageOpenSocket(page, wsUrl)).toBe("open");
    await control(request, MOCKS.current, "ws/drop");
    await expect.poll(() => pageCloseCode(page)).toBe(1006);
  });
});

test.describe("legacy instance (no A1, no A2)", () => {
  test("accepts Bearer in Chromium and Firefox, but not a WebSocket token", async ({ page }) => {
    const token = await pageLogin(page, MOCKS.legacy);
    expect(
      await pageFetch(page, `${MOCKS.legacy}/api/auth`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    ).toMatchObject({ status: 200 });

    const wsUrl = `${MOCKS.legacy.replace("https", "wss")}/api/ws?token=${token}`;
    expect(await pageOpenSocket(page, wsUrl)).toBe("failed");
  });
});

test.describe("instances the dashboard cannot use", () => {
  test("without inst.cors: CORS fails, the opaque probe succeeds", async ({ page }) => {
    expect(await pageFetch(page, `${MOCKS.noCors}/api/ping`)).toHaveProperty("error");
    const opaque = await page.evaluate(async (url) => {
      try {
        const response = await fetch(url, { mode: "no-cors" });
        return response.type;
      } catch (error) {
        return String(error);
      }
    }, `${MOCKS.noCors}/api/ping`);
    expect(opaque).toBe("opaque");
  });

  test("booted with another origin: CORS fails", async ({ page }) => {
    expect(await pageFetch(page, `${MOCKS.otherOrigin}/api/ping`)).toHaveProperty("error");
  });
});
