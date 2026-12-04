/**
 * Everything that happens per instance once it is reachable (SPECIFICATION.md §7.2–§7.7.3):
 * sessions and logins (manual and automatic), the event stream with its initial sync, status
 * maintained from event payloads, coalesced refetches, reconnects with back-off, the liveness
 * check, token expiry and address resolution.
 *
 * Server data lives in the TanStack Query cache under {@link instanceQueryKey}. Only this class
 * fetches it; components only read the cache, so nothing can poll by accident.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { StoreApi } from "zustand/vanilla";
import { hostKind, hostOf, ipCandidates } from "../model/addresses";
import { hostnameOf, toHardwareSummary } from "../model/hardware";
import type { Instance, InstanceAddress, LastKnown } from "../model/instance";
import { productName, storageSummary, type StorageSummary } from "../model/installation";
import { applyStatusEvent, deriveInstanceStatus, isStatusEvent } from "../model/status";
import type { ConnectionsState } from "../store/connections";
import type { CredentialsState, KnownPassword } from "../store/credentials";
import type { InstancesState } from "../store/instances";
import type { SessionsState } from "../store/sessions";
import type { SettingsState } from "../store/settings";
import { t } from "../utils/i18n";
import { jwtExpiry } from "../utils/jwt";
import { createLimiter } from "../utils/limiter";
import { logger } from "../utils/logger";
import { AgamaClient, ApiError } from "./agamaClient";
import { EventStream, type WebSocketFactory } from "./eventStream";
import type { LocalNetworkPermission } from "./localNetwork";
import { probe as runProbe, type ProbeResult } from "./probe";
import { terminalUrl } from "./terminal";
import type {
  AgamaEvent,
  FinishAction,
  Issue,
  JsonObject,
  Question,
  Status,
  SystemInfo,
} from "./types";

export const COALESCE_MS = 250;
export const LIVENESS_INTERVAL_MS = 60_000;
export const LIVENESS_TIMEOUT_MS = 5_000;
/** Reconnect back-off (§7.7.3); after the last step the periodic 30 s probe takes over. */
export const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000];
export const TOKEN_REFRESH_BEFORE_MS = 5 * 60_000;
export const SESSION_CHECK_MS = 30_000;
const DEFAULT_TOKEN_LIFETIME_MS = 24 * 60 * 60_000;
const MAX_PASSWORDS_PER_ATTEMPT = 5;
const LOGIN_CONCURRENCY = 4;
const REQUESTS_PER_INSTANCE = 6;
const REQUESTS_TOTAL = 24;
const LAST_KNOWN_INTERVAL_MS = 10_000;

export type QueryKind = "status" | "issues" | "questions" | "system" | "config" | "proposal";

export const instanceQueryKey = (id: string, kind: QueryKind) => ["instance", id, kind] as const;

/** Event → the queries it invalidates (§7.7.3). Status events update the status in place. */
const INVALIDATIONS: Record<string, QueryKind[]> = {
  IssuesChanged: ["issues"],
  QuestionAdded: ["questions"],
  QuestionAnswered: ["questions"],
  SystemChanged: ["system"],
  ConfigChanged: ["config", "proposal"],
  ProposalChanged: ["config", "proposal"],
};

/** What the install confirmation shows per instance (§7.7.1) */
export interface InstallSummary {
  product?: string | undefined;
  /** undefined: "No storage changes planned" */
  storage?: StorageSummary | undefined;
}

export type LoginOutcome =
  | { ok: true }
  | { ok: false; reason: "wrongPassword" }
  | { ok: false; reason: "error"; error: unknown };

interface Live {
  stream?: EventStream | undefined;
  /** Status events waiting for the next flush, or for the initial status fetch */
  statusBuffer: AgamaEvent[];
  syncing: boolean;
  pending: Set<QueryKind>;
  flushTimer?: ReturnType<typeof setTimeout> | undefined;
  livenessTimer?: ReturnType<typeof setInterval> | undefined;
  /** Index into RECONNECT_DELAYS_MS while reconnecting, else -1 */
  reconnectAttempt: number;
  reconnectTimer?: ReturnType<typeof setTimeout> | undefined;
  lastKnownAt: number;
  lastKnownJson?: string;
  /** Known-password list version for which automatic login failed (§7.3.2) */
  autoLoginFailedVersion?: number | undefined;
  /** The user logged out: no automatic login until they log in again */
  loggedOut: boolean;
  /** Token expiry for which the silent re-login was already tried */
  refreshTriedFor?: number | undefined;
  /** A finish action was sent: when the installer then goes away, it is `stopped` (§7.7.2) */
  finishRequested?: FinishAction | undefined;
}

export interface InstanceManagerOptions {
  instances: StoreApi<InstancesState>;
  connections: StoreApi<ConnectionsState>;
  sessions: StoreApi<SessionsState>;
  credentials: StoreApi<CredentialsState>;
  settings: StoreApi<SettingsState>;
  queryClient: QueryClient;
  fetch?: typeof fetch;
  createSocket?: WebSocketFactory;
  localNetworkPermission?: () => Promise<LocalNetworkPermission>;
  now?: () => number;
}

/** What the manager needs from the probe scheduler (§7.2.1). */
export interface ProbeRequester {
  probe(id: string): Promise<void>;
  probeAll(): void;
}

export class InstanceManager {
  private readonly lives = new Map<string, Live>();
  private readonly loginLimit = createLimiter(LOGIN_CONCURRENCY);
  private readonly totalLimit = createLimiter(REQUESTS_TOTAL);
  private readonly instanceLimits = new Map<string, <T>(task: () => Promise<T>) => Promise<T>>();
  private readonly now: () => number;
  private scheduler: ProbeRequester | undefined;

  constructor(private readonly o: InstanceManagerOptions) {
    this.now = o.now ?? Date.now;
    // Nothing refetches this data on demand, so it must stay cached while no component shows it.
    o.queryClient.setQueryDefaults(["instance"], { gcTime: Infinity, staleTime: Infinity });
  }

  attach(scheduler: ProbeRequester): void {
    this.scheduler = scheduler;
  }

  /** Starts the subscriptions and the session check; returns a function that stops everything. */
  start(): () => void {
    const stops: (() => void)[] = [];
    stops.push(
      this.o.instances.subscribe((state, previous) => {
        const ids = new Set(state.instances.map((i) => i.id));
        for (const old of previous.instances) if (!ids.has(old.id)) this.forget(old.id);
      }),
    );
    stops.push(
      this.o.credentials.subscribe((state, previous) => {
        if (state.version !== previous.version) this.scheduler?.probeAll();
      }),
    );
    stops.push(
      this.o.settings.subscribe((state, previous) => {
        if (state.settings.autoLogin && !previous.settings.autoLogin) this.scheduler?.probeAll();
      }),
    );
    const timer = setInterval(() => this.checkSessions(), SESSION_CHECK_MS);
    stops.push(() => clearInterval(timer));
    return () => {
      for (const stop of stops) stop();
      for (const id of [...this.lives.keys()]) this.disconnect(id);
    };
  }

  // ------------------------------------------------------------------ helpers

  private live(id: string): Live {
    let live = this.lives.get(id);
    if (!live) {
      live = {
        statusBuffer: [],
        syncing: false,
        pending: new Set(),
        reconnectAttempt: -1,
        lastKnownAt: 0,
        loggedOut: false,
      };
      this.lives.set(id, live);
    }
    return live;
  }

  private instance(id: string): Instance | undefined {
    return this.o.instances.getState().instances.find((i) => i.id === id);
  }

  /** An unexpired token for the instance, if any. */
  token(id: string): string | undefined {
    const session = this.o.sessions.getState().sessions[id];
    return session && session.expiresAt > this.now() ? session.token : undefined;
  }

  expiresAt(id: string): number | undefined {
    return this.o.sessions.getState().sessions[id]?.expiresAt;
  }

  /** A client for the instance's active address with its session, for one-off calls (§7.8). */
  api(id: string): AgamaClient | undefined {
    const instance = this.instance(id);
    return instance ? this.client(id, instance.activeAddress) : undefined;
  }

  private client(id: string, address: string): AgamaClient {
    return new AgamaClient(
      address,
      () => this.token(id),
      this.o.fetch ? { fetch: this.o.fetch } : {},
    );
  }

  /** At most 6 requests per instance and 24 in total are in flight (§7.7.4). */
  private limited<T>(id: string, task: () => Promise<T>): Promise<T> {
    let limit = this.instanceLimits.get(id);
    if (!limit) {
      limit = createLimiter(REQUESTS_PER_INSTANCE);
      this.instanceLimits.set(id, limit);
    }
    return limit(() => this.totalLimit(task));
  }

  private setState(id: string, patch: Parameters<ConnectionsState["set"]>[1]): void {
    this.o.connections.getState().set(id, patch);
  }

  // ------------------------------------------------------------------ probe (§7.2.3)

  /** The probe the scheduler runs: diagnosis, then automatic login, then the initial sync. */
  probe = async (instance: Instance, depth = 0): Promise<ProbeResult> => {
    const id = instance.id;
    const live = this.live(id);
    const address = instance.activeAddress;
    const token = this.token(id);
    const result = await runProbe(address, {
      ...(this.o.fetch ? { fetch: this.o.fetch } : {}),
      ...(this.o.localNetworkPermission
        ? { localNetworkPermission: this.o.localNetworkPermission }
        : {}),
      ...(token
        ? { session: { token, openEventStream: () => this.openStream(id, address, token) } }
        : {}),
    });

    if (result.state === "connected") {
      this.endReconnect(id);
      await this.sync(id);
      this.startLiveness(id);
      return result;
    }

    // Not connected: no event stream, unless a newer probe has opened one for another address.
    if (live.stream?.address === address) this.disconnect(id);

    // After Reboot, Power off or Halt the installer is gone, which is not an error (§7.7.2). The
    // decision rests on the flag and this probe, not on the close code.
    if (live.finishRequested) {
      this.endReconnect(id);
      return { ...result, state: "stopped" };
    }

    if (result.state === "unreachableOrUntrusted") {
      // Try the other known addresses before declaring the instance unreachable (§7.2.4).
      const alternative = await this.findReachableAddress(instance);
      if (alternative) {
        this.o.instances.getState().setActiveAddress(id, alternative);
        return result; // the scheduler probes the new address
      }
      if (live.reconnectAttempt >= 0) {
        if (live.reconnectAttempt < RECONNECT_DELAYS_MS.length) {
          this.scheduleReconnect(id);
          return { ...result, state: "reconnecting" };
        }
        this.endReconnect(id);
      }
      return result;
    }
    this.endReconnect(id);

    if (result.state === "needsLogin") {
      if (token) this.o.sessions.getState().remove(id); // rejected or expired
      if (depth > 0) return result;
      const login = await this.autoLogin(id);
      if (login === "ok") {
        const latest = this.instance(id);
        return latest ? this.probe(latest, depth + 1) : result;
      }
      if (login === "failed") return { ...result, state: "loginFailed" };
    }
    return result;
  };

  private async findReachableAddress(instance: Instance): Promise<string | undefined> {
    const others = instance.addresses.filter((a) => a.url !== instance.activeAddress && !a.stale);
    for (const address of others) {
      try {
        if (await this.client(instance.id, address.url).ping(LIVENESS_TIMEOUT_MS))
          return address.url;
      } catch {
        // next one
      }
    }
    return undefined;
  }

  // ------------------------------------------------------------------ login (§7.3)

  private storeSession(id: string, token: string): void {
    const expiresAt = jwtExpiry(token) ?? this.now() + DEFAULT_TOKEN_LIFETIME_MS;
    this.o.sessions.getState().set({ instanceId: id, token, expiresAt });
    this.live(id).refreshTriedFor = undefined;
  }

  /** Known passwords to try: the one that worked last first, then the rest in order (max 5). */
  private passwordsToTry(id: string): KnownPassword[] {
    const { knownPasswords, hints } = this.o.credentials.getState();
    const hint = hints.get(id);
    const ordered = [
      ...knownPasswords.filter((p) => p.id === hint),
      ...knownPasswords.filter((p) => p.id !== hint),
    ];
    return ordered.slice(0, MAX_PASSWORDS_PER_ATTEMPT);
  }

  /** Tries the known passwords one after another; "ok" stores the session. */
  private async tryPasswords(id: string): Promise<"ok" | "failed" | "error"> {
    const instance = this.instance(id);
    if (!instance) return "error";
    const client = this.client(id, instance.activeAddress);
    for (const password of this.passwordsToTry(id)) {
      try {
        const token = await client.login(password.secret);
        this.storeSession(id, token);
        this.o.credentials.getState().setHint(id, password.id);
        return "ok";
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) return "error";
      }
    }
    return "failed";
  }

  /** Automatic login with known passwords (§7.3.2), at most 4 instances in parallel. */
  private async autoLogin(id: string): Promise<"ok" | "failed" | "skipped"> {
    const live = this.live(id);
    const { knownPasswords, version } = this.o.credentials.getState();
    if (!this.o.settings.getState().settings.autoLogin || live.loggedOut) return "skipped";
    if (knownPasswords.length === 0) return "skipped";
    if (live.autoLoginFailedVersion === version) return "failed";

    this.setState(id, { state: "loggingIn" });
    const result = await this.loginLimit(() => this.tryPasswords(id));
    if (result === "ok") {
      live.autoLoginFailedVersion = undefined;
      return "ok";
    }
    if (result === "failed") {
      live.autoLoginFailedVersion = version;
      return "failed";
    }
    return "skipped";
  }

  /**
   * Manual login (§7.3.1). On success the token is stored, the password is optionally added to the
   * known passwords, and the instance is probed again (steps 4–5 of §7.2.3).
   */
  async login(id: string, password: string, remember: boolean): Promise<LoginOutcome> {
    const instance = this.instance(id);
    if (!instance) return { ok: false, reason: "error", error: new Error("Unknown instance") };
    const previous = this.o.connections.getState().connections[id]?.state ?? "needsLogin";
    this.setState(id, { state: "loggingIn" });
    let token: string;
    try {
      token = await this.loginLimit(() => this.client(id, instance.activeAddress).login(password));
    } catch (error) {
      this.setState(id, { state: previous === "loggingIn" ? "needsLogin" : previous });
      if (error instanceof ApiError && error.status === 401)
        return { ok: false, reason: "wrongPassword" };
      return { ok: false, reason: "error", error };
    }
    this.storeSession(id, token);
    const live = this.live(id);
    live.loggedOut = false;
    live.autoLoginFailedVersion = undefined;
    if (remember) {
      const credentials = this.o.credentials.getState();
      const entry = credentials.remember(
        password,
        t("Password %s", credentials.knownPasswords.length + 1),
      );
      this.o.credentials.getState().setHint(id, entry.id);
    }
    await this.scheduler?.probe(id);
    return { ok: true };
  }

  /** Logout (§7.3.1): `DELETE /api/auth` best effort, and the session is discarded. */
  async logout(id: string): Promise<void> {
    const instance = this.instance(id);
    if (instance) await this.client(id, instance.activeAddress).logout();
    this.o.sessions.getState().remove(id);
    this.o.credentials.getState().clearHint(id);
    this.live(id).loggedOut = true;
    this.disconnect(id);
    this.setState(id, { state: "needsLogin" });
  }

  /**
   * The product and storage summary for the install confirmation (§7.7.1): config and proposal
   * fetched now, the device tree from the cached system information.
   */
  async installSummary(id: string): Promise<InstallSummary> {
    const api = this.api(id);
    if (!api) throw new ApiError("unexpected", t("Not connected"));
    const [config, proposal] = await Promise.all([
      this.limited(id, api.getConfig),
      this.limited(id, () => api.getProposal()),
    ]);
    const system =
      this.o.queryClient.getQueryData<SystemInfo>(instanceQueryKey(id, "system")) ??
      (await this.limited(id, api.getSystem));
    return { product: productName(config, system), storage: storageSummary(proposal, system) };
  }

  /** `GET /api/config` for the Configuration tab (§8.2), within the request limits. */
  async fetchConfig(id: string): Promise<JsonObject> {
    const api = this.api(id);
    if (!api) throw new ApiError("unexpected", t("Not connected"));
    return this.limited(id, api.getConfig);
  }

  /** Starts the installation (§7.7.1); progress arrives through the event stream. */
  async install(id: string): Promise<void> {
    const api = this.api(id);
    if (!api) throw new ApiError("unexpected", t("Not connected"));
    await this.limited(id, () => api.install());
  }

  /**
   * Reboot, Power off or Halt (§7.7.2). The flag is set first: the installer may go away before
   * it answers, which counts as success. A rejection (an HTTP error) clears it again.
   */
  async finish(id: string, action: FinishAction): Promise<void> {
    const api = this.api(id);
    if (!api) throw new ApiError("unexpected", t("Not connected"));
    const live = this.live(id);
    live.finishRequested = action;
    this.setState(id, { finishAction: action });
    try {
      await this.limited(id, () => api.finish(action));
    } catch (error) {
      if (error instanceof ApiError && error.kind !== "http") return;
      live.finishRequested = undefined;
      this.setState(id, { finishAction: undefined });
      throw error;
    }
  }

  /** Retry: forgets a finish action (e.g. booted into the installer again) and probes (§7.7.2). */
  retry(id: string): Promise<void> | undefined {
    const live = this.lives.get(id);
    if (live?.finishRequested) {
      live.finishRequested = undefined;
      this.setState(id, { finishAction: undefined });
    }
    return this.scheduler?.probe(id);
  }

  /** The instance's logs as a tar.gz archive (§7.7.2). */
  async downloadLogs(id: string): Promise<Blob> {
    const api = this.api(id);
    if (!api) throw new ApiError("unexpected", t("Not connected"));
    return this.limited(id, () => api.downloadLogs());
  }

  /** The Agama UI, already logged in (§7.6). */
  uiUrl(id: string): string | undefined {
    const instance = this.instance(id);
    if (!instance) return undefined;
    const token = this.token(id);
    return token
      ? `${instance.activeAddress}/login?token=${encodeURIComponent(token)}`
      : `${instance.activeAddress}/`;
  }

  /** The terminal's WebSocket URL at the active address, with the session's token (§7.11). */
  terminalUrl(id: string): string | undefined {
    const instance = this.instance(id);
    const token = this.token(id);
    return instance && token ? terminalUrl(instance.activeAddress, token) : undefined;
  }

  /** Token expiry (§7.3.2): silent re-login 5 min before, disconnect when reached. */
  checkSessions(): void {
    const now = this.now();
    for (const session of Object.values(this.o.sessions.getState().sessions)) {
      const id = session.instanceId;
      const live = this.live(id);
      if (session.expiresAt <= now) {
        this.o.sessions.getState().remove(id);
        this.disconnect(id);
        this.setState(id, { state: "needsLogin" });
        void this.scheduler?.probe(id); // automatic login, if possible
      } else if (
        session.expiresAt - now <= TOKEN_REFRESH_BEFORE_MS &&
        live.refreshTriedFor !== session.expiresAt &&
        this.o.settings.getState().settings.autoLogin &&
        this.o.credentials.getState().knownPasswords.length > 0
      ) {
        live.refreshTriedFor = session.expiresAt;
        // The open socket stays: the server checks the token only at the handshake (§2.4).
        void this.loginLimit(() => this.tryPasswords(id));
      }
    }
  }

  // ------------------------------------------------------------------ event stream (§7.7.3)

  private async openStream(id: string, address: string, token: string): Promise<boolean> {
    const stream: EventStream = new EventStream(
      address,
      token,
      {
        onEvent: (event) => this.onEvent(id, stream, event),
        onClose: () => this.onStreamClosed(id, stream),
      },
      this.o.createSocket,
    );
    if (!(await stream.open())) return false;
    if (!this.instance(id)) {
      stream.close();
      return false;
    }
    const live = this.live(id);
    const old = live.stream;
    live.stream = stream;
    // The old socket (e.g. on the previous address) closes only after the new one is open.
    old?.close();
    return true;
  }

  private onEvent(id: string, stream: EventStream, event: AgamaEvent): void {
    const live = this.live(id);
    if (live.stream !== stream) return;
    if (isStatusEvent(event)) {
      live.statusBuffer.push(event);
    } else {
      for (const kind of INVALIDATIONS[event.type] ?? []) live.pending.add(kind);
    }
    live.flushTimer ??= setTimeout(() => this.flush(id), COALESCE_MS);
  }

  /** Applies buffered status events and refetches invalidated queries, at most every 250 ms. */
  private flush(id: string): void {
    const live = this.live(id);
    live.flushTimer = undefined;
    if (!live.syncing && live.statusBuffer.length > 0) {
      const events = live.statusBuffer;
      live.statusBuffer = [];
      this.o.queryClient.setQueryData<Status>(instanceQueryKey(id, "status"), (status) =>
        status ? events.reduce(applyStatusEvent, status) : status,
      );
      this.recordLastKnown(id);
    }
    const kinds = [...live.pending];
    live.pending.clear();
    for (const kind of kinds) void this.refetch(id, kind);
  }

  private onStreamClosed(id: string, stream: EventStream): void {
    const live = this.live(id);
    if (live.stream !== stream) return;
    this.handleDisconnect(id);
  }

  /** The stream closed by itself: show `reconnecting` and probe with back-off (§7.7.3). */
  private handleDisconnect(id: string): void {
    const live = this.live(id);
    this.disconnect(id);
    this.setState(id, { state: "reconnecting" });
    live.reconnectAttempt = 0;
    this.scheduleReconnect(id);
  }

  private scheduleReconnect(id: string): void {
    const live = this.live(id);
    const delay =
      RECONNECT_DELAYS_MS[Math.min(live.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    live.reconnectAttempt++;
    clearTimeout(live.reconnectTimer);
    live.reconnectTimer = setTimeout(() => void this.scheduler?.probe(id), delay);
  }

  private endReconnect(id: string): void {
    const live = this.live(id);
    live.reconnectAttempt = -1;
    clearTimeout(live.reconnectTimer);
    live.reconnectTimer = undefined;
  }

  /** `GET /api/ping` every 60 s with a 5 s timeout detects dead connections (§7.7.3). */
  private startLiveness(id: string): void {
    const live = this.live(id);
    if (live.livenessTimer) return;
    live.livenessTimer = setInterval(() => {
      const instance = this.instance(id);
      if (!instance || !live.stream) return;
      const stream = live.stream;
      void this.client(id, instance.activeAddress)
        .ping(LIVENESS_TIMEOUT_MS)
        .catch(() => false)
        .then((ok) => {
          if (!ok && live.stream === stream) this.handleDisconnect(id);
        });
    }, LIVENESS_INTERVAL_MS);
  }

  /** Closes the stream and stops the timers of an instance (it stays registered). */
  private disconnect(id: string): void {
    const live = this.lives.get(id);
    if (!live) return;
    live.stream?.close();
    live.stream = undefined;
    clearInterval(live.livenessTimer);
    live.livenessTimer = undefined;
    clearTimeout(live.flushTimer);
    live.flushTimer = undefined;
    live.statusBuffer = [];
    live.pending.clear();
    this.endReconnect(id);
  }

  /** The instance was removed: forget its session, hint, data and timers. */
  private forget(id: string): void {
    this.disconnect(id);
    this.lives.delete(id);
    this.instanceLimits.delete(id);
    this.o.sessions.getState().remove(id);
    this.o.credentials.getState().clearHint(id);
    this.o.queryClient.removeQueries({ queryKey: ["instance", id] });
  }

  // ------------------------------------------------------------------ data

  /**
   * The initial sync after every (re)open of the socket: status, issues and questions, plus the
   * system information if it is not cached yet. Status events that arrive meanwhile are buffered
   * and applied on top of the snapshot (§7.7.3).
   */
  private async sync(id: string): Promise<void> {
    const live = this.live(id);
    live.syncing = true;
    try {
      await Promise.all([
        this.refetch(id, "status"),
        this.refetch(id, "issues"),
        this.refetch(id, "questions"),
      ]);
    } finally {
      live.syncing = false;
    }
    this.flush(id);
    if (this.o.queryClient.getQueryData(instanceQueryKey(id, "system")) === undefined) {
      void this.refetch(id, "system");
    }
  }

  /**
   * Reads the system information again, which tests the IP addresses again and switches to one that
   * answers (§7.2.4): after the user accepted its certificate from the "Trust IP address" hint.
   */
  async recheckAddresses(id: string): Promise<void> {
    await this.refetch(id, "system");
  }

  /** Refetches everything now (the Refresh action). */
  async refresh(id: string): Promise<void> {
    await Promise.all(
      (["status", "issues", "questions", "system"] as const).map((kind) => this.refetch(id, kind)),
    );
  }

  private async refetch(id: string, kind: QueryKind): Promise<void> {
    const instance = this.instance(id);
    if (!instance) return;
    const client = this.client(id, instance.activeAddress);
    const fetchers: Partial<Record<QueryKind, () => Promise<unknown>>> = {
      status: client.getStatus,
      issues: client.getIssues,
      questions: client.getQuestions,
      system: client.getSystem,
    };
    const fetcher = fetchers[kind];
    if (!fetcher) {
      // Config and proposal are fetched only while shown (the Configuration tab, §8.2): this
      // refetches an open view, and marks other copies stale for the next time.
      void this.o.queryClient.invalidateQueries({ queryKey: instanceQueryKey(id, kind) });
      return;
    }
    try {
      const data = await this.limited(id, fetcher);
      this.o.queryClient.setQueryData(instanceQueryKey(id, kind), data);
      if (kind === "system") void this.resolveAddresses(id, data as SystemInfo);
      this.recordLastKnown(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // The token was rejected: log in again (§5.4).
        this.o.sessions.getState().remove(id);
        this.disconnect(id);
        this.setState(id, { state: "needsLogin" });
        void this.scheduler?.probe(id);
        return;
      }
      logger.warn(`Cannot load ${kind} of ${instance.activeAddress}`, error);
    }
  }

  /** Caches what is needed to show an offline instance (§11), at most every 10 s while unchanged. */
  private recordLastKnown(id: string): void {
    const live = this.live(id);
    const instance = this.instance(id);
    if (!instance) return;
    const data = <T>(kind: QueryKind) =>
      this.o.queryClient.getQueryData<T>(instanceQueryKey(id, kind));
    const system = data<SystemInfo>("system");
    const status = data<Status>("status");
    const issues = data<Issue[]>("issues");
    const questions = data<Question[]>("questions");

    const lastKnown: LastKnown = {
      ...instance.lastKnown,
      seenAt: new Date(this.now()).toISOString(),
    };
    if (system) {
      const hostname = hostnameOf(system);
      if (hostname) lastKnown.hostname = hostname;
      lastKnown.hardware = toHardwareSummary(system);
    }
    if (status && issues && questions)
      lastKnown.status = deriveInstanceStatus(status, issues, questions);

    const json = JSON.stringify({ ...lastKnown, seenAt: undefined });
    const changedKind = lastKnown.status?.kind !== instance.lastKnown?.status?.kind;
    const changedFacts =
      lastKnown.hostname !== instance.lastKnown?.hostname || system !== undefined;
    if (
      json !== live.lastKnownJson &&
      (changedKind || changedFacts || this.now() - live.lastKnownAt >= LAST_KNOWN_INTERVAL_MS)
    ) {
      live.lastKnownJson = json;
      live.lastKnownAt = this.now();
      this.o.instances.getState().setLastKnown(id, lastKnown);
    }
  }

  // ------------------------------------------------------------------ addresses (§7.2.4)

  /**
   * Updates the known addresses from the system information: the IP addresses of the NICs.
   * Addresses that disappeared are marked stale. No `.local` name is derived from the host name:
   * the name an instance gets on the network may differ and change while it runs; the current one
   * comes from the discovery server (§7.9.2). With `preferIpAddress`, the first IP that answers
   * becomes the active address.
   */
  private async resolveAddresses(id: string, system: SystemInfo): Promise<void> {
    const instance = this.instance(id);
    if (!instance) return;
    const ips = ipCandidates(toHardwareSummary(system).nics, instance.addedUrl);
    const derived = ips;

    const addresses: InstanceAddress[] = instance.addresses.map((address) => {
      if (address.source !== "system-info") return address;
      const stale = !derived.includes(address.url);
      if (stale === Boolean(address.stale)) return address;
      const updated: InstanceAddress = { ...address };
      if (stale) updated.stale = true;
      else delete updated.stale;
      return updated;
    });
    for (const url of derived) {
      if (!addresses.some((a) => a.url === url)) {
        addresses.push({ url, kind: hostKind(hostOf(url)), source: "system-info" });
      }
    }
    if (JSON.stringify(addresses) !== JSON.stringify(instance.addresses)) {
      this.o.instances.getState().setAddresses(id, addresses);
    }

    const activeKind = hostKind(hostOf(instance.activeAddress));
    if (!this.o.settings.getState().settings.preferIpAddress) return;
    if (activeKind === "ipv4" || activeKind === "ipv6" || ips.length === 0) return;
    for (const ip of ips) {
      let ok = false;
      try {
        ok = await this.client(id, ip).ping(LIVENESS_TIMEOUT_MS);
      } catch {
        ok = false;
      }
      if (ok) {
        this.setState(id, { ipHint: undefined });
        this.o.instances.getState().updateAddress(id, ip, { certTrusted: true });
        // The scheduler probes the new address; its socket replaces the old one when it opens.
        this.o.instances.getState().setActiveAddress(id, ip);
        return;
      }
    }
    // Keep the name, and suggest trusting the IP so the instance keeps working if the name changes.
    this.setState(id, { ipHint: ips[0] });
  }
}
