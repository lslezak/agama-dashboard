import "@patternfly/react-core/dist/styles/base.css";
// The spacing utilities (pf-v6-u-mt-md, …): not part of base.css
import "@patternfly/react-styles/css/utilities/Spacing/spacing.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { FileProtocolNotice } from "./components/common/FileProtocolNotice";
import { applyAppearance } from "./utils/theme";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

// The App applies the chosen appearance itself (§8.1); the file:// notice follows the OS.
const fromFile = window.location.protocol === "file:";
if (fromFile) applyAppearance({ colorScheme: "system", contrast: "system" });

createRoot(container).render(
  <StrictMode>{fromFile ? <FileProtocolNotice /> : <App />}</StrictMode>,
);
