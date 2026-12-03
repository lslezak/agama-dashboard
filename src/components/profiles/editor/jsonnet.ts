/**
 * Jsonnet syntax highlighting for Monaco, which has none built in (SPECIFICATION.md §7.8.3).
 * Highlighting only: Jsonnet is evaluated on the instance (§7.8.5), never in the dashboard.
 */
import type * as Monaco from "monaco-editor";

export const JSONNET = "jsonnet";

const language: Monaco.languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".jsonnet",
  keywords: [
    "assert",
    "else",
    "error",
    "false",
    "for",
    "function",
    "if",
    "import",
    "importbin",
    "importstr",
    "in",
    "local",
    "null",
    "self",
    "super",
    "tailstrict",
    "then",
    "true",
  ],
  operators: [
    "=",
    "+",
    "-",
    "*",
    "/",
    "%",
    "==",
    "!=",
    "<",
    ">",
    "<=",
    ">=",
    "&&",
    "||",
    "!",
    "::",
    ":::",
    "+:",
  ],
  symbols: /[=><!~?:&|+\-*/^%]+/,
  escapes: /\\(?:[bfnrt\\"'/]|u[0-9A-Fa-f]{4})/,
  tokenizer: {
    root: [
      [/\|\|\|/, { token: "string", next: "@textBlock" }],
      [/std\b/, "type.identifier"],
      [/[a-zA-Z_$][\w$]*/, { cases: { "@keywords": "keyword", "@default": "identifier" } }],
      { include: "@whitespace" },
      [/[{}()[\]]/, "@brackets"],
      [/@symbols/, { cases: { "@operators": "operator", "@default": "" } }],
      [/\d+(\.\d+)?([eE][-+]?\d+)?/, "number"],
      [/[;,.]/, "delimiter"],
      [/@?"/, { token: "string.quote", next: "@stringDouble" }],
      [/@?'/, { token: "string.quote", next: "@stringSingle" }],
    ],
    whitespace: [
      [/[ \t\r\n]+/, "white"],
      [/\/\*/, "comment", "@comment"],
      [/\/\/.*$/, "comment"],
      [/#.*$/, "comment"],
    ],
    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"],
    ],
    stringDouble: [
      [/[^\\"]+/, "string"],
      [/@escapes/, "string.escape"],
      [/\\./, "string.escape.invalid"],
      [/"/, { token: "string.quote", next: "@pop" }],
    ],
    stringSingle: [
      [/[^\\']+/, "string"],
      [/@escapes/, "string.escape"],
      [/\\./, "string.escape.invalid"],
      [/'/, { token: "string.quote", next: "@pop" }],
    ],
    textBlock: [
      [/\|\|\|/, { token: "string", next: "@pop" }],
      [/.*$/, "string"],
    ],
  },
};

const configuration: Monaco.languages.LanguageConfiguration = {
  comments: { lineComment: "//", blockComment: ["/*", "*/"] },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"', notIn: ["string"] },
    { open: "'", close: "'", notIn: ["string"] },
  ],
};

export function registerJsonnet(monaco: typeof Monaco): void {
  if (monaco.languages.getLanguages().some((l) => l.id === JSONNET)) return;
  monaco.languages.register({ id: JSONNET, extensions: [".jsonnet", ".libsonnet"] });
  monaco.languages.setMonarchTokensProvider(JSONNET, language);
  monaco.languages.setLanguageConfiguration(JSONNET, configuration);
}
