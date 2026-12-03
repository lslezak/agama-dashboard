import "@patternfly/react-core/dist/styles/base.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { FileProtocolNotice } from "./components/common/FileProtocolNotice";
import { followSystemTheme } from "./utils/theme";

followSystemTheme();

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

createRoot(container).render(
  <StrictMode>
    {window.location.protocol === "file:" ? <FileProtocolNotice /> : <App />}
  </StrictMode>,
);
