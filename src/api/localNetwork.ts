/**
 * The browser's local-network permission (SPECIFICATION.md §4.1). The permission name is not known
 * to every browser, so failures mean "unsupported".
 */
export type LocalNetworkPermission = PermissionState | "unsupported";

const DESCRIPTOR = { name: "local-network-access" } as unknown as PermissionDescriptor;

async function queryStatus(
  permissions: Permissions | undefined,
): Promise<PermissionStatus | undefined> {
  try {
    return await permissions?.query(DESCRIPTOR);
  } catch {
    return undefined;
  }
}

export async function queryLocalNetworkPermission(
  permissions: Permissions | undefined = globalThis.navigator?.permissions,
): Promise<LocalNetworkPermission> {
  return (await queryStatus(permissions))?.state ?? "unsupported";
}

/** Calls `onChange` with the current state and on every change; returns a function that stops. */
export function watchLocalNetworkPermission(
  onChange: (state: LocalNetworkPermission) => void,
  permissions: Permissions | undefined = globalThis.navigator?.permissions,
): () => void {
  let stopped = false;
  let status: PermissionStatus | undefined;
  const listener = () => {
    if (!stopped && status) onChange(status.state);
  };
  void queryStatus(permissions).then((result) => {
    if (stopped) return;
    status = result;
    onChange(result?.state ?? "unsupported");
    result?.addEventListener("change", listener);
  });
  return () => {
    stopped = true;
    status?.removeEventListener("change", listener);
  };
}
