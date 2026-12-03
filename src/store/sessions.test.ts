import { describe, expect, it } from "vitest";
import { bindSessionStorage, createSessionsStore, loadSessions, SESSIONS_KEY } from "./sessions";

const session = (instanceId: string, expiresAt: number) => ({
  instanceId,
  token: `t-${instanceId}`,
  expiresAt,
});

describe("sessions (§9.3)", () => {
  it("loads valid, unexpired sessions only", () => {
    const raw = JSON.stringify([session("a", 2000), session("b", 500), { instanceId: "c" }]);
    expect(Object.keys(loadSessions(raw, 1000))).toEqual(["a"]);
    expect(loadSessions(null, 0)).toEqual({});
    expect(loadSessions("{", 0)).toEqual({});
    expect(loadSessions("{}", 0)).toEqual({});
  });

  it("stores sessions in the selected storage and removes them from the others", () => {
    const store = createSessionsStore({ a: session("a", 2000) });
    sessionStorage.clear();
    localStorage.clear();
    localStorage.setItem(SESSIONS_KEY, "[]");
    let target: Storage = sessionStorage;
    const binding = bindSessionStorage(store, () => target, [localStorage, sessionStorage]);
    expect(localStorage.getItem(SESSIONS_KEY)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(SESSIONS_KEY) ?? "")).toHaveLength(1);

    store.getState().set(session("b", 3000));
    expect(JSON.parse(sessionStorage.getItem(SESSIONS_KEY) ?? "")).toHaveLength(2);

    target = localStorage;
    binding.persistNow();
    expect(sessionStorage.getItem(SESSIONS_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? "")).toHaveLength(2);

    store.getState().remove("a");
    store.getState().remove("a");
    expect(Object.keys(store.getState().sessions)).toEqual(["b"]);
    binding.stop();
    store.getState().remove("b");
    expect(JSON.parse(localStorage.getItem(SESSIONS_KEY) ?? "")).toHaveLength(1);
  });
});
