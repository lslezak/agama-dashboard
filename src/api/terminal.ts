/**
 * A shell on an Agama instance (SPECIFICATION.md §7.11), through Agama's terminal WebSocket
 * `wss://<host>/api/terminal/ws` (agama-server `terminal/web.rs`, the endpoint of Agama's own web
 * terminal). Every connection starts a new shell as root; closing it ends the shell. There is no
 * session to resume, so a lost connection is not reconnected silently.
 *
 * Binary frames carry the keystrokes and the shell's output. Text frames carry JSON control
 * messages: the client sends `{"type": "resize", "cols", "rows"}`; the server sends
 * `{"type": "exit", "code"}` when the shell ended on its own, or `{"type": "killed", "signal"}`,
 * right before it closes the socket.
 */
import type { WebSocketFactory } from "./eventStream";

/** `https://host:port` → `wss://host:port/api/terminal/ws?token=…`; like the event stream (§5.4) */
export function terminalUrl(address: string, token: string): string {
  const url = new URL("/api/terminal/ws", address);
  url.protocol = "wss:";
  url.searchParams.set("token", token);
  return url.toString();
}

/** How a terminal session ended */
export type TerminalEnd =
  /** The shell exited on its own: `exit`, `exit n`, Ctrl-D */
  | { kind: "exit"; code: number }
  /** The shell was killed by a signal (a crash, an out-of-memory kill, …) */
  | { kind: "killed"; signal: number }
  /** The connection closed without a message from the shell, after it was open */
  | { kind: "lost" }
  /** The connection could not be opened */
  | { kind: "failed" };

export interface TerminalConnectionOptions {
  url: string;
  /** The shell's output */
  onOutput: (data: Uint8Array) => void;
  /** Called once, when the session is over; not after {@link TerminalConnection.close} */
  onEnd: (end: TerminalEnd) => void;
  /** Called when the connection is open: the size can be sent */
  onOpen?: () => void;
  createSocket?: WebSocketFactory;
}

const isNumber = (value: unknown): value is number => typeof value === "number";

/** One terminal session: one WebSocket, one shell. */
export class TerminalConnection {
  private readonly socket: WebSocket;
  private opened = false;
  private ended = false;

  constructor(private readonly o: TerminalConnectionOptions) {
    const create = o.createSocket ?? ((url: string) => new WebSocket(url));
    this.socket = create(o.url);
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () => {
      this.opened = true;
      this.o.onOpen?.();
    };
    this.socket.onmessage = (message: MessageEvent) => this.receive(message.data);
    this.socket.onerror = () => undefined; // a close follows
    this.socket.onclose = () => this.end(this.opened ? { kind: "lost" } : { kind: "failed" });
  }

  /** Whether keystrokes and sizes can be sent */
  get isOpen(): boolean {
    return !this.ended && this.socket.readyState === WebSocket.OPEN;
  }

  /** Keystrokes, as xterm.js reports them */
  send(data: string): void {
    if (this.isOpen) this.socket.send(new TextEncoder().encode(data));
  }

  resize(cols: number, rows: number): void {
    if (this.isOpen) this.socket.send(JSON.stringify({ type: "resize", cols, rows }));
  }

  /** Ends the session on purpose: the shell is stopped, `onEnd` is not called. */
  close(): void {
    this.ended = true;
    this.socket.onopen = null;
    this.socket.onmessage = null;
    this.socket.onclose = null;
    try {
      this.socket.close();
    } catch {
      // already closed
    }
  }

  private receive(data: unknown): void {
    if (this.ended) return;
    if (typeof data !== "string") {
      // Not `instanceof`: an ArrayBuffer of another realm (window, test environment) is one too.
      if (Object.prototype.toString.call(data) === "[object ArrayBuffer]")
        this.o.onOutput(new Uint8Array(data as ArrayBuffer));
      return;
    }
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      return; // not a message this client understands
    }
    if (typeof message !== "object" || message === null) return;
    const m = message as Record<string, unknown>;
    if (m["type"] === "exit") this.end({ kind: "exit", code: isNumber(m["code"]) ? m["code"] : 0 });
    if (m["type"] === "killed")
      this.end({ kind: "killed", signal: isNumber(m["signal"]) ? m["signal"] : 0 });
  }

  private end(end: TerminalEnd): void {
    if (this.ended) return;
    this.ended = true;
    this.o.onEnd(end);
  }
}
