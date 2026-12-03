import { QueryClient } from "@tanstack/react-query";

/**
 * Server state cache (SPECIFICATION.md §5.2, §7.7.3).
 *
 * Live updates come only from the instances' WebSocket event streams, which invalidate queries.
 * There is deliberately **no polling**: no `refetchInterval`, and no refetch on window focus or
 * reconnect, because the event stream (with its resync after a reconnect) keeps the data current.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchInterval: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: Infinity,
        retry: 1,
      },
    },
  });
}
