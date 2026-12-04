/**
 * The terminal of an instance in a modal dialog (SPECIFICATION.md §7.11). Loaded lazily, with
 * xterm.js: most sessions of the dashboard never open a terminal.
 */
import {
  Button,
  Flex,
  FlexItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@patternfly/react-core";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { TerminalConnection, type TerminalEnd } from "../../api/terminal";
import { addressLabel } from "../../model/addresses";
import { displayName, type Instance } from "../../model/instance";
import { useServices } from "../../services";
import { t } from "../../utils/i18n";
import "./TerminalDialog.css";

const FONT = '14px "Red Hat Mono"';

export function terminalTitle(instance: Instance): string {
  const name = displayName(instance);
  const address = addressLabel(instance.activeAddress);
  return t("Terminal: %s", name === address ? name : `${name} (${address})`);
}

export default function TerminalDialog({
  instance,
  onClose,
}: {
  instance: Instance;
  onClose: () => void;
}) {
  const { manager } = useServices();
  const id = instance.id;
  // State, not a ref: the modal renders its content into a portal after its first render.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const againButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const start = useRef<() => void>(undefined);
  // The latest onClose, for the session's callbacks: the session must not restart with it.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  const [state, setState] = useState(t("Connecting…"));
  /** Whether a session ended and a new one can be started */
  const [canRestart, setCanRestart] = useState(false);

  useEffect(() => {
    if (!container) return;
    let disposed = false;
    let connection: TerminalConnection | undefined;
    let terminal: Terminal | undefined;
    let observer: ResizeObserver | undefined;

    const ended = (end: TerminalEnd) => {
      connection = undefined;
      if (disposed || !terminal) return;
      if (end.kind === "exit") {
        // Like closing a terminal window anywhere else (and Agama's terminal panel)
        close.current();
        return;
      }
      setCanRestart(true);
      if (end.kind === "killed") {
        terminal.write(`\r\n[${t("terminated by signal %s", end.signal)}]\r\n`);
        setState(t("The shell was terminated by signal %s.", end.signal));
      } else if (end.kind === "lost") {
        terminal.write(`\r\n[${t("connection lost")}]\r\n`);
        setState(t("The connection was lost."));
      } else {
        setState(t("Cannot connect to the terminal."));
        void (async () => {
          const has =
            (await manager
              .api(id)
              ?.hasTerminal()
              .catch(() => true)) ?? true;
          if (!has && !disposed) {
            setState(t("This Agama version has no terminal."));
            setCanRestart(false);
          }
        })();
      }
    };

    start.current = () => {
      if (!terminal) return;
      const fitted = terminal;
      setCanRestart(false);
      fitted.reset();
      const url = manager.terminalUrl(id);
      if (url === undefined) {
        setState(t("Not logged in. Log in to the instance in the dashboard, then try again."));
        setCanRestart(true);
        return;
      }
      setState(t("Connecting…"));
      connection = new TerminalConnection({
        url,
        onOpen: () => {
          setState(t("Connected"));
          connection?.resize(fitted.cols, fitted.rows);
        },
        onOutput: (data) => fitted.write(data),
        onEnd: ended,
      });
      fitted.focus();
    };

    void (async () => {
      // xterm.js measures the font when it opens, so it has to be loaded (PatternFly declares it,
      // and the browser loads it only when used). The terminal must not depend on a monospace font
      // of the operator's system: where there is none, a proportional one is spread over the cells.
      await document.fonts.load(FONT).catch(() => undefined);
      if (disposed) return;
      terminal = new Terminal({
        cursorBlink: true,
        fontSize: 14,
        fontFamily: '"Red Hat Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
      });
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      // The way out for keyboard users (WCAG 2.1.2): the terminal takes Tab and almost every key.
      // xterm.js sends nothing for Ctrl+Shift+letter, so this one costs nothing; as in Agama.
      terminal.attachCustomKeyEventHandler((event) => {
        const leave =
          event.ctrlKey &&
          event.shiftKey &&
          !event.altKey &&
          !event.metaKey &&
          event.key.toLowerCase() === "l";
        if (!leave) return true;
        if (event.type === "keydown") {
          event.preventDefault();
          (againButton.current ?? closeButton.current)?.focus();
        }
        return false;
      });
      terminal.onData((data) => connection?.send(data));
      terminal.onResize(({ cols, rows }) => connection?.resize(cols, rows));
      terminal.open(container);
      fit.fit();
      observer = new ResizeObserver(() => fit.fit());
      observer.observe(container);
      start.current?.();
    })();

    return () => {
      disposed = true;
      start.current = undefined;
      observer?.disconnect();
      connection?.close();
      terminal?.dispose();
    };
  }, [container, manager, id]);

  return (
    <Modal
      variant="large"
      isOpen
      onClose={onClose}
      // Escape belongs to the shell (vi, less, …) while the terminal has the focus.
      onEscapePress={() => {
        if (!container?.contains(document.activeElement)) onClose();
      }}
      aria-labelledby="terminal-title"
      aria-describedby="terminal-state"
    >
      <ModalHeader
        title={terminalTitle(instance)}
        labelId="terminal-title"
        description={
          <Flex justifyContent={{ default: "justifyContentSpaceBetween" }}>
            <FlexItem>
              <span id="terminal-state" role="status">
                {state}
              </span>
            </FlexItem>
            <FlexItem className="terminal-dialog__hint">
              {t("Ctrl+Shift+L leaves the terminal")}
            </FlexItem>
          </Flex>
        }
      />
      <ModalBody>
        <div
          ref={setContainer}
          className="terminal-dialog__screen"
          role="group"
          aria-label={t("Terminal")}
        />
      </ModalBody>
      <ModalFooter>
        {canRestart && (
          <Button ref={againButton} variant="primary" onClick={() => start.current?.()}>
            {t("New session")}
          </Button>
        )}
        <Button ref={closeButton} variant={canRestart ? "link" : "secondary"} onClick={onClose}>
          {t("Close")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
