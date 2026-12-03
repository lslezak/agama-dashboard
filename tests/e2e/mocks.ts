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
} as const;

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
