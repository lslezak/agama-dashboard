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
import { finishBlocker, installBlocker } from "../../model/installation";
import type { ConnectionState } from "../../model/instance";
import { deriveInstanceStatus, loadBlocker, type InstanceStatus } from "../../model/status";
import { useConnection, useServices, type Services } from "../../services";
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
  const lastKnown = instance.lastKnown;

  return useMemo(() => {
    const view: InstanceView = { live: connected };
    const statusShown = shownStatus(state, status, issues, questions, lastKnown);
    if (statusShown) view.status = statusShown;
    const hardware = system ? toHardwareSummary(system) : lastKnown?.hardware;
    if (hardware) view.hardware = hardware;
    if (issues) view.issues = issues;
    if (questions) view.questions = questions;
    if (system) view.system = system;
    return view;
  }, [connected, state, status, issues, questions, system, lastKnown]);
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

/** Live while connected or reconnecting, else the last known status (§7.5). */
function shownStatus(
  state: ConnectionState,
  status: Status | undefined,
  issues: Issue[] | undefined,
  questions: Question[] | undefined,
  lastKnown: Instance["lastKnown"],
): InstanceStatus | undefined {
  const derived =
    status && issues && questions ? deriveInstanceStatus(status, issues, questions) : undefined;
  return (
    (state === "connected" || state === "reconnecting" ? derived : undefined) ?? lastKnown?.status
  );
}

export interface InstanceSituation {
  state: ConnectionState;
  status?: InstanceStatus | undefined;
}

/** Connection state and shown status of several instances, keyed by instance id. */
export function useInstanceSituations(
  instances: readonly Instance[],
): Record<string, InstanceSituation> {
  const { connections } = useServices();
  const states = useStore(connections, (state) => state.connections);
  const kinds = ["status", "issues", "questions"] as const;
  const data = useQueries({
    queries: instances.flatMap((instance) =>
      kinds.map((kind) => ({ queryKey: instanceQueryKey(instance.id, kind), queryFn: skipToken })),
    ),
    combine: (results) => results.map((result) => result.data),
  });
  return Object.fromEntries(
    instances.map((instance, index) => {
      const state = states[instance.id]?.state ?? "unknown";
      const [status, issues, questions] = data.slice(index * 3, index * 3 + 3) as [
        Status | undefined,
        Issue[] | undefined,
        Question[] | undefined,
      ];
      return [
        instance.id,
        { state, status: shownStatus(state, status, issues, questions, instance.lastKnown) },
      ];
    }),
  );
}

/** Why each instance cannot install now (§7.7.1), keyed by instance id. */
export function useInstallBlockers(
  instances: readonly Instance[],
): Record<string, string | undefined> {
  const situations = useInstanceSituations(instances);
  return Object.fromEntries(
    instances.map((i) => {
      const { state, status } = situations[i.id] ?? { state: "unknown" };
      return [i.id, installBlocker(state, status)];
    }),
  );
}

/** Why each instance cannot reboot, power off or halt now (§7.7.2), keyed by instance id. */
export function useFinishBlockers(
  instances: readonly Instance[],
): Record<string, string | undefined> {
  const situations = useInstanceSituations(instances);
  return Object.fromEntries(
    instances.map((i) => {
      const { state, status } = situations[i.id] ?? { state: "unknown" };
      return [i.id, finishBlocker(state, status)];
    }),
  );
}

/** The situation of an instance right now, outside rendering (e.g. in an event handler). */
export function situationNow(services: Services, instance: Instance): InstanceSituation {
  const state = services.connections.getState().connections[instance.id]?.state ?? "unknown";
  const get = <T>(kind: QueryKind) =>
    services.queryClient.getQueryData<T>(instanceQueryKey(instance.id, kind));
  return {
    state,
    status: shownStatus(
      state,
      get<Status>("status"),
      get<Issue[]>("issues"),
      get<Question[]>("questions"),
      instance.lastKnown,
    ),
  };
}
