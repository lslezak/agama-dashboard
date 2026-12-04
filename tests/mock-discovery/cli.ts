#!/usr/bin/env node
/**
 * Starts a mock Agama discovery server (SPECIFICATION.md §13.3).
 *
 *   npm run mock-discovery -- [options]
 *
 *   --port <n>             listen port (default 9580; 0 = random)
 *   --fake <file>          initial instances: {"instances": [{name, host, port?, addresses, …}]},
 *                          the format of agama-discovery-server's --fake option
 *   --scan-ms <n>          duration of a scan (default 3000)
 *   --allow-origin <o>     allowed origin (default "*")
 *
 * The instance list is changed with `POST /__control/instances` ({"instances": […]}); see
 * tests/mock-discovery/mockDiscovery.ts.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { MockDiscovery, type MockDiscoveryOptions, type Observation } from "./mockDiscovery.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "9580" },
    fake: { type: "string" },
    "scan-ms": { type: "string" },
    "allow-origin": { type: "string" },
  },
});

const options: MockDiscoveryOptions = { port: Number(values.port) };
if (values.fake) {
  const file = JSON.parse(readFileSync(values.fake, "utf8")) as { instances?: Observation[] };
  options.instances = file.instances ?? [];
}
if (values["scan-ms"]) options.scanMs = Number(values["scan-ms"]);
if (values["allow-origin"]) options.allowOrigin = values["allow-origin"];

const mock = new MockDiscovery(options);
const url = await mock.start();
console.log(`mock-discovery listening on ${url} (${options.instances?.length ?? 0} instances)`);

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  await mock.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
