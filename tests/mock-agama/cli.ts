#!/usr/bin/env node
/**
 * Starts one or more mock Agama instances (SPECIFICATION.md §13.3).
 *
 *   npm run mock-agama -- [options]
 *
 *   --port <n>          listen port (default 9443; 0 = random)
 *   --host <address>    listen address (default 127.0.0.1)
 *   --cors <value>      inst.cors value: an exact origin, "*" (default) or "none"
 *   --password <p>      root password (default "agama")
 *   --legacy            an Agama build without A1 and A2
 *   --no-auth           treat every request as logged in (no login needed)
 *   --advertise-ip <ip> report this IPv4 address for the NICs in /api/system
 *   --preset <name>     initial state: initial (default), product, ready, finished
 *   --time-scale <f>    speed of recorded timelines, 1 = real time (default), 0.01 = 100× faster
 *   --scenario <file>   JSON scenario to run after start (see MockAgama.runScenario)
 *   --instances <file>  JSON array of instance options; starts several instances
 *
 * Prints one line per instance: "mock-agama <name> listening on <url>".
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { MockAgama, type MockAgamaOptions, type Scenario } from "./mockAgama.ts";
import type { PresetName } from "./types.ts";

interface InstanceSpec extends MockAgamaOptions {
  scenario?: Scenario;
}

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "9443" },
    host: { type: "string" },
    cors: { type: "string", default: "*" },
    password: { type: "string" },
    legacy: { type: "boolean", default: false },
    "no-auth": { type: "boolean", default: false },
    "advertise-ip": { type: "string" },
    preset: { type: "string" },
    "time-scale": { type: "string" },
    scenario: { type: "string" },
    instances: { type: "string" },
    name: { type: "string" },
  },
});

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function specFromFlags(): InstanceSpec {
  const spec: InstanceSpec = {
    port: Number(values.port),
    cors: values.cors === "none" ? null : (values.cors ?? "*"),
    legacy: values.legacy ?? false,
    noAuth: values["no-auth"] ?? false,
  };
  if (values.name) spec.name = values.name;
  if (values.host) spec.host = values.host;
  if (values.password) spec.password = values.password;
  if (values["advertise-ip"]) spec.advertiseIp = values["advertise-ip"];
  if (values.preset) spec.preset = values.preset as PresetName;
  if (values["time-scale"]) spec.timeScale = Number(values["time-scale"]);
  if (values.scenario) spec.scenario = readJson<Scenario>(values.scenario);
  return spec;
}

const specs: InstanceSpec[] = values.instances
  ? readJson<InstanceSpec[]>(values.instances)
  : [specFromFlags()];
const instances: MockAgama[] = [];

for (const [index, { scenario, ...options }] of specs.entries()) {
  const mock = new MockAgama({ name: options.name ?? `agama-${index + 1}`, ...options });
  const url = await mock.start();
  instances.push(mock);
  const flags = [mock.legacy ? "legacy (no A1/A2)" : "A1+A2", `cors=${mock.cors ?? "none"}`];
  if (mock.noAuth) flags.push("no auth");
  console.log(`mock-agama ${mock.name} listening on ${url} [${flags.join(", ")}]`);
  if (scenario) mock.runScenario(scenario);
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await Promise.all(instances.map((mock) => mock.stop()));
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
