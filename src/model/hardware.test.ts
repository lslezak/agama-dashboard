import { describe, expect, it } from "vitest";
import systemInitial from "../../tests/mock-agama/fixtures/system.initial.json";
import systemProduct from "../../tests/mock-agama/fixtures/system.product.json";
import { formatBytes, formatDisks, formatNics, hostnameOf, toHardwareSummary } from "./hardware";

describe("toHardwareSummary (§7.5)", () => {
  it("maps the recorded system information", () => {
    const summary = toHardwareSummary(systemProduct);
    expect(summary.nics).toEqual([
      expect.objectContaining({
        name: "enp0s3",
        type: "ethernet",
        mac: "08:00:27:94:AE:70",
        addresses: expect.arrayContaining(["192.168.1.104/24"]) as unknown,
      }),
    ]);
    expect(summary.disks?.length).toBeGreaterThan(0);
    expect(summary.memoryBytes).toBeGreaterThan(0);
    expect(summary.cpu).toBeTruthy();
    expect(hostnameOf(systemProduct)).toBe("agama");
  });

  it("has no disks before a product is selected", () => {
    const summary = toHardwareSummary(systemInitial);
    expect(summary.disks).toBeUndefined();
    expect(summary.nics).toHaveLength(1);
  });

  it("tolerates missing and malformed fields", () => {
    expect(toHardwareSummary({})).toEqual({ nics: [] });
    expect(toHardwareSummary({ network: { devices: [null, 3, { name: 1 }] } }).nics).toEqual([
      { name: "?", type: "unknown", addresses: [] },
    ]);
    expect(hostnameOf({ hostname: { hostname: "" } })).toBeUndefined();
  });
});

describe("formatting", () => {
  it("uses binary units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(4 * 1024 ** 3)).toBe("4 GiB");
    expect(formatBytes(1.5 * 1024 ** 4)).toBe("1.5 TiB");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024 * 1024 - 100)).toBe("1 MiB");
    expect(formatBytes(1024 * 1024 - 1024)).toBe("1023 KiB");
    expect(formatBytes(1024 * 9.96)).toBe("10 KiB");
  });

  it("groups network interfaces by type", () => {
    const nic = (type: string) => ({ name: "n", type, addresses: [] });
    expect(formatNics([])).toBe("–");
    expect(formatNics([nic("ethernet")])).toBe("1 × ethernet");
    expect(formatNics([nic("ethernet"), nic("wireless"), nic("ethernet")])).toBe(
      "2 × ethernet, 1 × wireless",
    );
  });

  it("groups disks by size", () => {
    expect(formatDisks([])).toBe("–");
    expect(formatDisks([{ name: "vda", sizeBytes: 32 * 1024 ** 3 }])).toBe("1 × 32 GiB");
    expect(
      formatDisks([
        { name: "a", sizeBytes: 512 * 1024 ** 3 },
        { name: "b", sizeBytes: 512 * 1024 ** 3 },
        { name: "c", sizeBytes: 1024 ** 4 },
      ]),
    ).toBe("3 disks: 2 × 512 GiB, 1 × 1 TiB");
  });
});
