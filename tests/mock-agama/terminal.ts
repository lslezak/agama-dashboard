/**
 * A fake of Agama's terminal endpoint `wss://<host>/api/terminal/ws` (agama-server
 * `terminal/web.rs`): binary frames carry the keystrokes and the shell's output, text frames JSON
 * control messages. The client sends `{"type": "resize", "cols", "rows"}`; the server announces the
 * end with `{"type": "exit", "code"}` or `{"type": "killed", "signal"}` right before closing.
 *
 * Instead of a shell, a line editor with a few commands:
 * * `stty size`: prints "<rows> <cols>" of the last resize (24 80 before one);
 * * `echo <text>`: prints the text;
 * * `exit [n]` or Ctrl-D on an empty line: exits with n (default 0);
 * * `kill`: is killed by signal 9;
 * * `drop`: closes the connection without a message, like a lost network;
 * * anything else: "bash: <command>: command not found".
 */
import type { WebSocket } from "ws";

const PROMPT = "mock:~ # ";

export function startFakeShell(socket: WebSocket, name: string): void {
  let rows = 24;
  let cols = 80;
  let line = "";
  const write = (text: string) => socket.send(Buffer.from(text), { binary: true });
  const end = (message: { type: "exit"; code: number } | { type: "killed"; signal: number }) => {
    socket.send(JSON.stringify(message));
    socket.close();
  };

  write(`Welcome to the terminal of mock Agama ${name}\r\n${PROMPT}`);

  const run = (command: string) => {
    const [name = "", ...args] = command.trim().split(/\s+/);
    if (name === "") return write(PROMPT);
    if (name === "exit") return end({ type: "exit", code: Number(args[0] ?? 0) || 0 });
    if (name === "kill") return end({ type: "killed", signal: 9 });
    if (name === "drop") return socket.terminate();
    if (command.trim() === "stty size") write(`${rows} ${cols}\r\n`);
    else if (name === "echo") write(`${args.join(" ")}\r\n`);
    else write(`bash: ${name}: command not found\r\n`);
    write(PROMPT);
  };

  socket.on("message", (data, isBinary) => {
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    if (!isBinary) {
      try {
        const message = JSON.parse(bytes.toString("utf8")) as {
          type?: string;
          cols?: number;
          rows?: number;
        };
        if (message.type === "resize" && message.cols && message.rows) {
          cols = message.cols;
          rows = message.rows;
        }
      } catch {
        // Agama logs and ignores invalid control messages.
      }
      return;
    }
    for (const char of bytes.toString("utf8")) {
      if (char === "\r" || char === "\n") {
        write("\r\n");
        const command = line;
        line = "";
        run(command);
      } else if (char === "\x7f") {
        if (line) {
          line = line.slice(0, -1);
          write("\b \b");
        }
      } else if (char === "\x04") {
        if (!line) end({ type: "exit", code: 0 });
      } else if (char >= " ") {
        line += char;
        write(char);
      }
    }
  });
}
