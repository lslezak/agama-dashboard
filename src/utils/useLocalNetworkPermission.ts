import { useEffect, useState } from "react";
import { watchLocalNetworkPermission, type LocalNetworkPermission } from "../api/localNetwork";

/** The browser's local-network permission state, kept up to date (SPECIFICATION.md §4.1). */
export function useLocalNetworkPermission(): LocalNetworkPermission {
  const [state, setState] = useState<LocalNetworkPermission>("unsupported");
  useEffect(() => watchLocalNetworkPermission(setState), []);
  return state;
}
