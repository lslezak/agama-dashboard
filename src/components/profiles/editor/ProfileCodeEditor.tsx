/**
 * The profile code editor (SPECIFICATION.md §7.8.3): PatternFly's CodeEditor on the locally
 * bundled Monaco, with JSON-schema validation for JSON and highlighting for Jsonnet.
 */
import { CodeEditor, Language } from "@patternfly/react-code-editor";
import { useEffect, useRef, useState } from "react";
import type { ProfileFormat } from "../../../model/profile";
import { t } from "../../../utils/i18n";
import { JSONNET } from "./jsonnet";
import { monaco } from "./monaco";
import "./ProfileCodeEditor.css";

export interface EditorMarker {
  severity: "error" | "warning" | "info";
  line: number;
  column: number;
  message: string;
}

export interface ProfileCodeEditorProps {
  value: string;
  format: ProfileFormat;
  onChange?: (value: string) => void;
  /** Ctrl+S (Cmd+S) inside the editor */
  onSave?: () => void;
  onMarkers?: (markers: EditorMarker[]) => void;
  isReadOnly?: boolean;
  height?: string;
  ariaLabel?: string;
}

function severityOf(severity: monaco.MarkerSeverity): EditorMarker["severity"] {
  if (severity === monaco.MarkerSeverity.Error) return "error";
  if (severity === monaco.MarkerSeverity.Warning) return "warning";
  return "info";
}

function useDarkTheme(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return dark;
}

export function ProfileCodeEditor({
  value,
  format,
  onChange,
  onSave,
  onMarkers,
  isReadOnly = false,
  height = "60vh",
  ariaLabel = t("Profile content"),
}: ProfileCodeEditorProps) {
  const dark = useDarkTheme();
  // The editor's command and listeners are registered once; they call the latest callbacks.
  const callbacks = useRef({ onSave, onMarkers });
  useEffect(() => {
    callbacks.current = { onSave, onMarkers };
  });
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);

  return (
    <CodeEditor
      code={value}
      onChange={(text) => onChange?.(text)}
      isReadOnly={isReadOnly}
      isDarkTheme={dark}
      isLineNumbersVisible
      isLanguageLabelVisible
      height={height}
      {...(format === "json"
        ? { language: Language.json }
        : { editorProps: { language: JSONNET } })}
      options={{
        ariaLabel,
        tabSize: 2,
        automaticLayout: true,
        fixedOverflowWidgets: true,
        // In a shadow DOM the context menu misses the theme's colors (CSS variables set by the
        // page's styles): it would be transparent.
        useShadowDOM: false,
      }}
      onEditorDidMount={(editor) => {
        editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () =>
          callbacks.current.onSave?.(),
        );
        const report = () => {
          const model = editor.getModel();
          if (!model) return;
          callbacks.current.onMarkers?.(
            monaco.editor
              .getModelMarkers({ resource: model.uri })
              .map((m) => ({
                severity: severityOf(m.severity),
                line: m.startLineNumber,
                column: m.startColumn,
                message: m.message,
              }))
              .sort((a, b) => a.line - b.line || a.column - b.column),
          );
        };
        const subscription = monaco.editor.onDidChangeMarkers(report);
        const languageChange = editor.onDidChangeModelLanguage(report);
        stop.current = () => {
          subscription.dispose();
          languageChange.dispose();
        };
        report();
      }}
    />
  );
}
