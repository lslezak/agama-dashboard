import type { APIRequestContext } from "@playwright/test";

/** The mock instances started by playwright.config.ts (tests/e2e/mock-instances.json). */
export const MOCKS = {
  /** A1 + A2, booted with the exact dashboard origin */
  current: "https://localhost:9443",
  /** Agama without A1 and A2 */
  legacy: "https://localhost:9444",
  /** booted without inst.cors */
  noCors: "https://localhost:9445",
  /** booted with another origin */
  otherOrigin: "https://localhost:9446",
  /** like `current`, with a product selected */
  second: "https://localhost:9447",
  /** like `current`, ready to install */
  third: "https://localhost:9448",
  /** like `current`, with the root password `OTHER_PASSWORD` instead of "agama" */
  otherPassword: "https://localhost:9449",
} as const;

/** The mock discovery server started by playwright.config.ts (tests/mock-discovery/) */
export const DISCOVERY = "http://localhost:9589";

/** Calls a mock's loopback-only control API (tests/mock-agama/mockAgama.ts). */
export async function control(
  request: APIRequestContext,
  mock: string,
  path: string,
  data: unknown = {},
): Promise<unknown> {
  const response = await request.post(`${mock}/__control/${path}`, { data });
  if (!response.ok()) throw new Error(`control ${path}: HTTP ${response.status()}`);
  return response.json();
}

/** Root password of the mocks, except `otherPassword` */
export const PASSWORD = "agama";
/** Root password of `MOCKS.otherPassword`: distinctive, so a leak into the page is detectable */
export const OTHER_PASSWORD = "pw-9449-secret";

export interface RequestLogEntry {
  method: string;
  path: string;
  status: number;
}

/** The requests a mock answered since its last reset (`GET /__control/requests`). */
export async function requestsOf(
  request: APIRequestContext,
  mock: string,
): Promise<RequestLogEntry[]> {
  const response = await request.get(`${mock}/__control/requests`);
  return (await response.json()) as RequestLogEntry[];
}

/**
 * Calls the mock discovery server's control API (tests/mock-discovery/mockDiscovery.ts): `reset`
 * restores tests/e2e/discovery-instances.json, `instances` replaces the list and sends the events.
 */
export async function discoveryControl(
  request: APIRequestContext,
  path: "reset" | "instances" | "mdns",
  data: unknown = {},
): Promise<void> {
  const response = await request.post(`${DISCOVERY}/__control/${path}`, { data });
  if (!response.ok()) throw new Error(`discovery control ${path}: HTTP ${response.status()}`);
}
