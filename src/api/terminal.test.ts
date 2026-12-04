import { describe, expect, it } from "vitest";
import { TerminalConnection, terminalUrl, type TerminalEnd } from "./terminal";

class FakeSocket {
  binaryType = "blob";
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: unknown[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: unknown) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = WebSocket.OPEN;
    this.onopen?.();
  }
  message(data: unknown) {
    this.onmessage?.({ data });
  }
  drop() {
    this.readyState = WebSocket.CLOSED;
    this.onclose?.();
  }
}

function connect() {
  const output: string[] = [];
  const ends: TerminalEnd[] = [];
  let opened = 0;
  let socket: FakeSocket | undefined;
  const connection = new TerminalConnection({
    url: "wss://agama.local/api/terminal/ws?token=t",
    onOutput: (data) => output.push(new TextDecoder().decode(data)),
    onEnd: (end) => ends.push(end),
    onOpen: () => opened++,
    createSocket: (url) => {
      socket = new FakeSocket(url);
      return socket as unknown as WebSocket;
    },
  });
  if (!socket) throw new Error("no socket");
  return { connection, socket, output, ends, opened: () => opened };
}

const bytes = (text: string) => new TextEncoder().encode(text).buffer;

describe("terminalUrl (§7.11)", () => {
  it("is the WebSocket of the active address, with the token like the event stream", () => {
    expect(terminalUrl("https://192.168.1.120:9443", "a.b c")).toBe(
      "wss://192.168.1.120:9443/api/terminal/ws?token=a.b+c",
    );
  });
});

describe("TerminalConnection (§7.11)", () => {
  it("passes keystrokes, output and the size, in Agama's frames", () => {
    const { connection, socket, output, opened } = connect();
    expect(socket.binaryType).toBe("arraybuffer");
    // Nothing is sent before the socket is open.
    connection.send("x");
    connection.resize(80, 24);
    expect(socket.sent).toEqual([]);

    socket.open();
    expect(opened()).toBe(1);
    connection.resize(120, 40);
    connection.send("ls -l\r");
    expect(socket.sent[0]).toBe('{"type":"resize","cols":120,"rows":40}');
    expect(new TextDecoder().decode(socket.sent[1] as Uint8Array)).toBe("ls -l\r");

    socket.message(bytes("agama:~ # "));
    socket.message("not json");
    socket.message('{"type":"somethingNew"}');
    expect(output).toEqual(["agama:~ # "]);
  });

  it.each<[string, unknown, TerminalEnd]>([
    ["an exit", { type: "exit", code: 3 }, { kind: "exit", code: 3 }],
    ["a kill", { type: "killed", signal: 11 }, { kind: "killed", signal: 11 }],
  ])("reports %s once, not the close that follows", (_name, message, end) => {
    const { socket, ends } = connect();
    socket.open();
    socket.message(JSON.stringify(message));
    socket.drop();
    expect(ends).toEqual([end]);
  });

  it("tells a lost connection from one that never opened", () => {
    const lost = connect();
    lost.socket.open();
    lost.socket.drop();
    expect(lost.ends).toEqual([{ kind: "lost" }]);

    const failed = connect();
    failed.socket.drop();
    expect(failed.ends).toEqual([{ kind: "failed" }]);
  });

  it("ends the shell on close, without reporting it", () => {
    const { connection, socket, ends, output } = connect();
    socket.open();
    connection.close();
    expect(socket.closed).toBe(true);
    socket.message(bytes("late"));
    socket.drop();
    expect(ends).toEqual([]);
    expect(output).toEqual([]);
  });
});
