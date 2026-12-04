import { beforeEach, describe, expect, it } from "vitest";
import { displayName, isRegistered, type Instance } from "../model/instance";
import { createInstancesStore, INSTANCES_KEY, loadInstances } from "./instances";

const NOW = new Date("2026-12-03T12:00:00Z");

function store() {
  let n = 0;
  return createInstancesStore({ newId: () => `id-${++n}`, now: () => NOW });
}

beforeEach(() => localStorage.clear());

describe("instances store", () => {
  it("adds an instance with its address", () => {
    const s = store();
    const added = s.getState().add("https://agama.local");
    expect(added).toEqual({
      id: "id-1",
      addedUrl: "https://agama.local",
      addresses: [{ url: "https://agama.local", kind: "mdns", source: "user" }],
      activeAddress: "https://agama.local",
      addedAt: "2026-12-03T12:00:00.000Z",
    });
    expect(s.getState().instances).toEqual([added]);
  });

  it("adds a discovered instance with all its addresses, the first one active (§7.9)", () => {
    const s = store();
    const added = s.getState().add(["https://192.168.1.120", "https://agama-2.local"]);
    expect(added).toMatchObject({
      addedUrl: "https://192.168.1.120",
      activeAddress: "https://192.168.1.120",
      addresses: [
        { url: "https://192.168.1.120", kind: "ipv4", source: "discovery" },
        { url: "https://agama-2.local", kind: "mdns", source: "discovery" },
      ],
    });
    // Persisted and loaded again
    expect(loadInstances(JSON.parse(JSON.stringify([added])))).toEqual([added]);
  });

  it("adds with a label, e.g. the mDNS name of a discovered instance", () => {
    const s = store();
    s.getState().add(["https://192.168.1.120", "https://agama-2.local"], " agama-2 ");
    s.getState().add("https://192.168.1.121", " ");
    expect(s.getState().instances.map((i) => i.label)).toEqual(["agama-2", undefined]);
    expect(s.getState().instances[1]).not.toHaveProperty("label");
  });

  it("renames and clears the label", () => {
    const s = store();
    const { id } = s.getState().add("https://192.168.1.10");
    s.getState().rename(id, "  lab-1  ");
    expect(s.getState().instances[0]?.label).toBe("lab-1");
    expect(displayName(s.getState().instances[0] as Instance)).toBe("lab-1");
    s.getState().rename(id, "  ");
    expect(s.getState().instances[0]).not.toHaveProperty("label");
    expect(displayName(s.getState().instances[0] as Instance)).toBe("192.168.1.10");
  });

  it("removes instances", () => {
    const s = store();
    const a = s.getState().add("https://agama.local");
    const b = s.getState().add("https://agama-2.local");
    s.getState().add("https://agama-3.local");
    s.getState().remove([a.id, b.id]);
    expect(s.getState().instances.map((i) => i.addedUrl)).toEqual(["https://agama-3.local"]);
  });

  it("changes the user's address and keeps other known addresses", () => {
    const s = store();
    const { id } = s.getState().add("https://agama.local");
    s.setState((state) => ({
      instances: state.instances.map((i) => ({
        ...i,
        addresses: [
          ...i.addresses,
          { url: "https://10.0.0.5", kind: "ipv4", source: "system-info" },
        ],
      })),
    }));
    s.getState().changeAddress(id, "https://agama-2.local");
    expect(s.getState().instances[0]).toMatchObject({
      addedUrl: "https://agama-2.local",
      activeAddress: "https://agama-2.local",
      addresses: [
        { url: "https://agama-2.local", kind: "mdns", source: "user" },
        { url: "https://10.0.0.5", kind: "ipv4", source: "system-info" },
      ],
    });
  });

  it("records probe results per address", () => {
    const s = store();
    const { id } = s.getState().add("https://agama.local");
    s.getState().updateAddress(id, "https://agama.local", { certTrusted: true, lastOkAt: "t" });
    expect(s.getState().instances[0]?.addresses[0]).toMatchObject({
      certTrusted: true,
      lastOkAt: "t",
    });
  });

  it("knows registered addresses", () => {
    const s = store();
    const { id } = s.getState().add("https://agama.local");
    const instances = s.getState().instances;
    expect(isRegistered("https://agama.local", instances)).toBe(true);
    expect(isRegistered("https://agama.local", instances, id)).toBe(false);
    expect(isRegistered("https://agama-2.local", instances)).toBe(false);
  });

  it("loads persisted instances and drops invalid entries", () => {
    const valid = store().getState().add("https://agama.local");
    localStorage.setItem(
      INSTANCES_KEY,
      JSON.stringify([
        valid,
        { id: 1 },
        { ...valid, addresses: [] },
        { ...valid, lastKnown: { hostname: "x" } },
      ]),
    );
    const loaded = createInstancesStore({ storage: localStorage });
    expect(loaded.getState().instances).toEqual([valid]);
    expect(loadInstances({ not: "an array" })).toEqual([]);
    expect(
      loadInstances([{ ...valid, label: "x", lastKnown: { hostname: "agama", seenAt: "t" } }]),
    ).toHaveLength(1);
  });
});
