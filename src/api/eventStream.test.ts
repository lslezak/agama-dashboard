import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../test/fakeAgama";
import { EventStream, eventStreamUrl } from "./eventStream";

function setup(timeoutMs = 5000) {
  const sockets: FakeSocket[] = [];
  const onEvent = vi.fn();
  const onClose = vi.fn();
  const stream = new EventStream(
    "https://agama.local:9443",
    "a.b.c",
    { onEvent, onClose },
    (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    timeoutMs,
  );
  return { stream, sockets, onEvent, onClose };
}

afterEach(() => vi.useRealTimers());

describe("EventStream (§2.4)", () => {
  it("builds the token URL", () => {
    expect(eventStreamUrl("https://[fd00::1]:8443", "x y")).toBe(
      "wss://[fd00::1]:8443/api/ws?token=x+y",
    );
  });

  it("opens, delivers valid events, and reports an unexpected close", async () => {
    const { stream, sockets, onEvent, onClose } = setup();
    const opened = stream.open();
    sockets[0]?.open();
    await expect(opened).resolves.toBe(true);
    expect(stream.isOpen).toBe(true);

    sockets[0]?.emit({ type: "IssuesChanged" });
    sockets[0]?.emit("{");
    sockets[0]?.emit('{"no":"type"}');
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({ type: "IssuesChanged" });
    expect(stream.invalidMessages).toBe(2);

    sockets[0]?.drop();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not report its own close", async () => {
    const { stream, sockets, onClose } = setup();
    const opened = stream.open();
    sockets[0]?.open();
    await opened;
    stream.close();
    expect(sockets[0]?.closed).toBe(true);
    expect(stream.isOpen).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("fails on error or rejection", async () => {
    const { stream, sockets, onClose } = setup();
    const opened = stream.open();
    sockets[0]?.fail();
    await expect(opened).resolves.toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    const failing = new EventStream(
      "https://agama.local",
      "t",
      { onEvent: vi.fn(), onClose },
      () => {
        throw new SyntaxError("bad URL");
      },
    );
    await expect(failing.open()).resolves.toBe(false);
  });

  it("gives up after the timeout", async () => {
    vi.useFakeTimers();
    const { stream, sockets } = setup(1000);
    const opened = stream.open();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(opened).resolves.toBe(false);
    expect(sockets[0]?.closed).toBe(true);
  });
});
