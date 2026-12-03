import { useEffect, useState } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { StorageVersionError } from "./components/common/StorageVersionError";
import { createQueryClient } from "./queryClient";
import { createRouter } from "./router";
import { createServices, ServicesProvider, type Services } from "./services";
import { checkSchemaVersion } from "./store/persistence";

interface AppProps {
  queryClient?: QueryClient;
  router?: ReturnType<typeof createRouter>;
  /** Stores and background work; tests pass their own (SPECIFICATION.md §5.1). */
  services?: Services;
  /** Persistent storage checked for its schema version (§6) */
  storage?: Storage;
}

export function App({ queryClient, router, services, storage }: AppProps) {
  const [client] = useState(() => queryClient ?? createQueryClient());
  const [appRouter] = useState(() => router ?? createRouter());
  const [store] = useState(() => storage ?? window.localStorage);
  const [schema] = useState(() => checkSchemaVersion(store));
  const [appServices] = useState(() => services ?? (schema.ok ? createServices() : undefined));

  useEffect(() => appServices?.start(), [appServices]);

  if (!schema.ok || !appServices) {
    return <StorageVersionError found={schema.ok ? "?" : schema.found} storage={store} />;
  }
  return (
    <ServicesProvider services={appServices}>
      <QueryClientProvider client={client}>
        <RouterProvider router={appRouter} />
      </QueryClientProvider>
    </ServicesProvider>
  );
}
