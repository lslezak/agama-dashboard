/**
 * Read-only access to the server data the instance manager keeps in the query cache. Components
 * never fetch (`skipToken`): the event stream keeps the data current (SPECIFICATION.md §7.7.3).
 */
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { instanceQueryKey, type QueryKind } from "../../api/instanceManager";
import type { Issue, Question, Status, SystemInfo } from "../../api/types";
import { toHardwareSummary, type HardwareSummary } from "../../model/hardware";
import type { Instance } from "../../model/instance";
import { deriveInstanceStatus, loadBlocker, type InstanceStatus } from "../../model/status";
import { useConnection, useServices } from "../../services";
import { useStore } from "zustand";

export function useInstanceQuery<T>(id: string, kind: QueryKind): T | undefined {
  return useQuery<T>({ queryKey: instanceQueryKey(id, kind), queryFn: skipToken }).data;
}

export interface InstanceView {
  status?: InstanceStatus;
  hardware?: HardwareSummary;
  issues?: Issue[];
  questions?: Question[];
  system?: SystemInfo;
  /** false: the data is the last known one (offline or reconnecting) and shown greyed (§7.5) */
  live: boolean;
}

/** Status and hardware: live while connected, else the last known values. */
export function useInstanceView(instance: Instance): InstanceView {
  const { state } = useConnection(instance.id);
  const status = useInstanceQuery<Status>(instance.id, "status");
  const issues = useInstanceQuery<Issue[]>(instance.id, "issues");
  const questions = useInstanceQuery<Question[]>(instance.id, "questions");
  const system = useInstanceQuery<SystemInfo>(instance.id, "system");
  const connected = state === "connected";

  return useMemo(() => {
    const view: InstanceView = { live: connected };
    const derived =
      status && issues && questions ? deriveInstanceStatus(status, issues, questions) : undefined;
    const statusShown =
      (state === "connected" || state === "reconnecting" ? derived : undefined) ??
      instance.lastKnown?.status;
    if (statusShown) view.status = statusShown;
    const hardware = system ? toHardwareSummary(system) : instance.lastKnown?.hardware;
    if (hardware) view.hardware = hardware;
    if (issues) view.issues = issues;
    if (questions) view.questions = questions;
    if (system) view.system = system;
    return view;
  }, [connected, state, status, issues, questions, system, instance.lastKnown]);
}

/** Why a profile cannot be loaded into each instance now (§7.8.5), keyed by instance id. */
export function useLoadBlockers(
  instances: readonly Instance[],
): Record<string, string | undefined> {
  const { connections } = useServices();
  const states = useStore(connections, (state) => state.connections);
  const statuses = useQueries({
    queries: instances.map((instance) => ({
      queryKey: instanceQueryKey(instance.id, "status"),
      queryFn: skipToken,
    })),
    combine: (results) => results.map((result) => result.data as Status | undefined),
  });
  return Object.fromEntries(
    instances.map((instance, index) => [
      instance.id,
      loadBlocker(states[instance.id]?.state ?? "unknown", statuses[index]),
    ]),
  );
}
