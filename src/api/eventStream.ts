/**
 * The event WebSocket of one instance (SPECIFICATION.md §2.4, §7.7.3):
 * `wss://<host>/api/ws?token=<jwt>`. The URL holds the token, so it is never logged or shown (§9.3).
 */
import { logger } from "../utils/logger";
import { isAgamaEvent, type AgamaEvent } from "./types";

export const SOCKET_OPEN_TIMEOUT_MS = 5_000;

export interface EventStreamHandlers {
  onEvent: (event: AgamaEvent) => void;
  /** The socket closed or failed after it had opened; not called after {@link EventStream.close}. */
  onClose: () => void;
}

export type WebSocketFactory = (url: string) => WebSocket;

/** `https://host:port` → `wss://host:port/api/ws?token=…` */
export function eventStreamUrl(address: string, token: string): string {
  const url = new URL("/api/ws", address);
  url.protocol = "wss:";
  url.searchParams.set("token", token);
  return url.toString();
}

export class EventStream {
  private socket: WebSocket | undefined;
  private closedByUs = false;
  /** Messages that were not valid events (counted for the debug log, §7.7.3) */
  invalidMessages = 0;

  constructor(
    readonly address: string,
    private readonly token: string,
    private readonly handlers: EventStreamHandlers,
    private readonly createSocket: WebSocketFactory = (url) => new WebSocket(url),
    private readonly timeoutMs = SOCKET_OPEN_TIMEOUT_MS,
  ) {}

  /** Opens the socket; resolves to whether it opened within the timeout. */
  open(): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (opened: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!opened) this.close();
        resolve(opened);
      };
      const timer = setTimeout(() => settle(false), this.timeoutMs);

      let socket: WebSocket;
      try {
        socket = this.createSocket(eventStreamUrl(this.address, this.token));
      } catch (error) {
        logger.warn("Cannot open the event stream", error);
        settle(false);
        return;
      }
      this.socket = socket;
      socket.onopen = () => settle(true);
      socket.onerror = () => settle(false);
      socket.onclose = () => {
        if (!settled) {
          settle(false);
          return;
        }
        if (!this.closedByUs) this.handlers.onClose();
      };
      socket.onmessage = (message: MessageEvent) => this.receive(message.data);
    });
  }

  private receive(data: unknown): void {
    let parsed: unknown;
    try {
      parsed = typeof data === "string" ? JSON.parse(data) : undefined;
    } catch {
      parsed = undefined;
    }
    if (isAgamaEvent(parsed)) {
      this.handlers.onEvent(parsed);
    } else {
      this.invalidMessages++;
      logger.debug(`Ignored an invalid event stream message (${this.invalidMessages} so far)`);
    }
  }

  get isOpen(): boolean {
    return this.socket?.readyState === 1; // WebSocket.OPEN
  }

  /** Closes the socket without reporting it as a disconnect. */
  close(): void {
    this.closedByUs = true;
    const socket = this.socket;
    this.socket = undefined;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // already closed
    }
  }
}
