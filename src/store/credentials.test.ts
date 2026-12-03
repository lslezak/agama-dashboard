import { describe, expect, it } from "vitest";
import { createCredentialsStore } from "./credentials";

function setup() {
  let n = 0;
  return createCredentialsStore(() => `p${++n}`);
}

describe("credentials (§7.3.2, §9.2)", () => {
  it("adds, relabels, reorders and removes known passwords, bumping the version", () => {
    const store = setup();
    const a = store.getState().add("Lab", "agama");
    const b = store.getState().add(" ", "linux");
    expect(b.label).toBe("Password");
    expect(store.getState().version).toBe(2);

    store.getState().move(b.id, -1);
    expect(store.getState().knownPasswords.map((p) => p.id)).toEqual([b.id, a.id]);
    store.getState().move(b.id, -1); // already first
    expect(store.getState().version).toBe(3);

    store.getState().relabel(a.id, "Lab default");
    expect(store.getState().knownPasswords[1]?.label).toBe("Lab default");

    store.getState().setHint("i1", a.id);
    store.getState().setHint("i2", b.id);
    store.getState().remove(a.id);
    expect(store.getState().knownPasswords.map((p) => p.id)).toEqual([b.id]);
    expect([...store.getState().hints.keys()]).toEqual(["i2"]);
    store.getState().clearHint("i2");
    expect(store.getState().hints.size).toBe(0);
  });

  it("remembers a password only once", () => {
    const store = setup();
    const first = store.getState().remember("agama", "Password 1");
    expect(store.getState().remember("agama", "Password 2")).toBe(first);
    expect(store.getState().knownPasswords).toHaveLength(1);
  });

  it("never touches any storage", () => {
    localStorage.clear();
    sessionStorage.clear();
    setup().getState().add("Lab", "secret-value");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});
