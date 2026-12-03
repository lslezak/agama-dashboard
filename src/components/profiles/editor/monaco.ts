/**
 * Monaco, bundled locally (SPECIFICATION.md §4): `@monaco-editor/react` would otherwise load it
 * from a CDN, which the CSP forbids (§9.1). Workers are bundled with Vite's `?worker` imports.
 * This module is only imported by the lazily loaded editor route (§11).
 */
import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/languages/features/json/json.worker?worker";
import schema from "../../../assets/agama/config.schema.json";
import { registerJsonnet } from "./jsonnet";

/** Agama's own `$id` of the schema; it is never fetched (`enableSchemaRequest: false`). */
export const SCHEMA_URI = "file:///usr/share/agama/openapi/nightly/schemas/config.schema.json";

self.MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) =>
    label === "json" ? new JsonWorker() : new EditorWorker(),
};

monaco.json.jsonDefaults.setDiagnosticsOptions({
  validate: true,
  allowComments: false,
  enableSchemaRequest: false,
  schemas: [{ uri: SCHEMA_URI, fileMatch: ["*"], schema }],
});
registerJsonnet(monaco);
loader.config({ monaco });

export { monaco };
