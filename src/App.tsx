import { useEffect, useLayoutEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { StorageVersionError } from "./components/common/StorageVersionError";
import { createRouter } from "./router";
import { createServices, ServicesProvider, type Services } from "./services";
import { checkSchemaVersion } from "./store/persistence";
import type { Settings } from "./store/settings";
import { applyAppearance } from "./utils/theme";

interface AppProps {
  router?: ReturnType<typeof createRouter>;
  /** Stores and background work; tests pass their own (SPECIFICATION.md §5.1). */
  services?: Services;
  /** Persistent storage checked for its schema version (§6) */
  storage?: Storage;
}

export function App({ router, services, storage }: AppProps) {
  const [appRouter] = useState(() => router ?? createRouter());
  const [store] = useState(() => storage ?? window.localStorage);
  const [schema] = useState(() => checkSchemaVersion(store));
  const [appServices] = useState(() => services ?? (schema.ok ? createServices() : undefined));

  useEffect(() => appServices?.start(), [appServices]);

  // The appearance settings (§8.1), applied before the first paint and on every change, also when
  // changed in another tab. Without services (the storage version error) they follow the OS.
  useLayoutEffect(() => {
    if (!appServices) return applyAppearance({ colorScheme: "system", contrast: "system" });
    const { settings } = appServices;
    const appearance = ({ colorScheme, contrast }: Settings) => ({ colorScheme, contrast });
    let stop = applyAppearance(appearance(settings.getState().settings));
    const unsubscribe = settings.subscribe(({ settings: now }, { settings: before }) => {
      if (now.colorScheme === before.colorScheme && now.contrast === before.contrast) return;
      stop();
      stop = applyAppearance(appearance(now));
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [appServices]);

  if (!schema.ok || !appServices) {
    return <StorageVersionError found={schema.ok ? "?" : schema.found} storage={store} />;
  }
  return (
    <ServicesProvider services={appServices}>
      <QueryClientProvider client={appServices.queryClient}>
        <RouterProvider router={appRouter} />
      </QueryClientProvider>
    </ServicesProvider>
  );
}
