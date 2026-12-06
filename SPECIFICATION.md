# Agama Dashboard – Specification

| | |
|---|---|
| Status | **Implemented** (first iteration): M0–M6 done (2026-12-03, §15). Draft 3 reviewed: Agama with A1 and A2 required, WebSocket only (§16). Discovery through the separate discovery server implemented (M7, 2026-12-04, §7.9). |
| Date | 2026-12-04 |
| Scope | This document is the single source of truth for the dashboard. The initial requirements are merged into it, and the original requirements document has been removed. |
| Agama reference | `agama/` at commit `7a54e553d` (HTTP API v2, `X-API-Version: 2`): upstream `89ac61956` plus changes A2 (`f26f6153b`) and A1 (`7a54e553d`), §3. The checkout is local reference material and is not part of this repository (`.gitignore`). |
| Verified against | Live Agama instance (Tumbleweed product set, VirtualBox VM), booted with `inst.cors=*`. A1, A2 and the user-accepted self-signed certificate verified on a build that includes A1 and A2 (2026-12-03, §13.4). |

---

## 1. Introduction

### 1.1 Purpose

The Agama Dashboard is a single-page web application for monitoring and controlling **several Agama
installer instances at once**. The operator can:

* register Agama instances and log in to them,
* see their state, basic hardware and installation progress,
* keep a local library of auto-installation profiles,
* load a profile into one or more instances, start the installation and watch it complete.

### 1.2 Key constraints

* **Static web page, no backend.** The dashboard is a set of static files (HTML/JS/CSS). All logic
  runs in the browser. The only network peers are the Agama instances.
* **No data is sent anywhere else.** No CDNs, web fonts, telemetry or update checks.
* **Login passwords are never logged or displayed** (§9.2). Passwords that are part of an
  installation configuration (for example the root password of the system being installed, in a
  profile) are configuration content: they may be shown where that content is shown (§9.2.1).
* **TypeScript + PatternFly**, with unit tests and end-to-end (e2e) tests.
* **Recent Agama only.** Instances must run an Agama build that includes changes A1 and A2 (§3).
  Live updates come only from the Agama WebSocket. There is no polling.

### 1.3 Non-goals (v1)

* Replacing the Agama web UI. Detailed configuration (storage, software selection, and so on) stays
  in the Agama UI, which the dashboard opens on demand (§7.6).
* Answering installer questions in the dashboard. Questions are shown and linked to the Agama UI
  (§7.7.5).
* Managing Agama instances that are not reachable directly from the operator's browser (no
  proxying or tunnelling).
* Supporting the legacy Agama v1 HTTP API. This is implicit: Agama versions with the v1 API predate
  `inst.cors` and cannot be reached cross-origin at all (§7.4.1).
* Supporting v2 Agama builds without A1 and A2 (§3). They are detected and rejected with
  `agamaTooOld` (§7.2.3). There is no polling fallback for them.
* Discovery without a helper program: browsers cannot browse mDNS (§2.6). Automatic discovery
  uses the separate Agama discovery server, which the operator runs on their own computer (§7.9).
  Without it, instances are added manually. Agama change A3 is not used.
* AutoYaST profiles (users convert them to Agama JSON first, §7.8.2).
* Embedding the Agama web UI in an iframe (it is opened in a new tab, §7.6).
* Storing login passwords in any form (§9.2).
* Mobile layouts (desktop browsers only, minimum width 1280 px).

### 1.4 Glossary

| Term | Meaning |
|---|---|
| Instance | One running Agama installer (one machine), reachable over HTTPS. |
| Dashboard origin | `scheme://host[:port]` the dashboard is served from, without any path. For the official GitHub Pages deployment this is `https://<owner>.github.io`. This exact value must be passed to `inst.cors=`. |
| Token | JWT returned by `POST /api/auth`. It is valid for 24 hours and signed by the instance's own secret. |
| Profile | An auto-installation configuration (JSON or Jsonnet) stored in the dashboard. |
| mDNS name | `*.local` host name announced by Avahi on the instance (default `agama.local`). |

---

## 2. Findings about Agama that shape the design

Everything in this section was checked in the source code and, where marked ✔, on the live test
instance. These findings drive most design decisions below.

### 2.1 HTTP API v2 (relevant subset)

All endpoints are under `https://<host>/api`. Every endpoint except `/ping` and `/auth` needs
authentication. Errors use RFC 9457 Problem Details (`application/problem+json`, with `type`,
`title`, `detail` and optionally `errors[]`).

| Method & path | Auth | Purpose in the dashboard | Notes |
|---|---|---|---|
| `GET /api/ping` | no | Reachability, CORS and certificate probe | `{"status":"success"}` ✔ |
| `POST /api/auth` `{"password": "…"}` | no | Log in (PAM, user `root`) | `200 {"token":"<jwt>"}`, also sets an `agamaToken` HttpOnly cookie. `401` if wrong. ✔ |
| `GET /api/auth` | yes | Check whether a token is still valid | `200` or `401` |
| `DELETE /api/auth` | yes | Log out | Only clears the cookie. The JWT stays valid until it expires. |
| `GET /api/status` | yes | Stage, running tasks, progress | `{"stage":"configuring","tasks":[],"progresses":[]}` ✔ |
| `GET /api/system` | yes | Hardware, hostname, network devices, storage devices, products | About 70–80 kB. Fetch on login and on demand only. `storage` and `bootloader` are present **only after a product is selected**: storage is probed then, and a `SystemChanged` event with scope `storage` follows. ✔ |
| `GET /api/config` | yes | Current user configuration | `{}` on a fresh instance. Contains configured passwords as entered, e.g. `root: { password, hashedPassword: false }` (§9.2.1). ✔ |
| `GET /api/extended_config` | yes | Configuration including defaults | ✔ |
| `PUT /api/config` (Config) | yes | Replace the whole configuration | `400` with schema errors ✔ |
| `PATCH /api/config` `{"update": Config}` | yes | Merge a configuration. This is what `agama config load` does. | `400` with schema errors ✔ |
| `GET /api/issues` | yes | Blocking issues | `[{"scope":"users","class":"noAuth","description":"…"}]` ✔ |
| `GET /api/questions` | yes | Questions | `[{"id", "class", "text", …, "answer"?}]` ✔. **Answered questions stay in the list** until the asking service deletes them, and auto-answered ones (questions policy `auto`) carry `answer` from the start. Only entries without `answer` are pending (`agama-utils/src/question/service.rs`). |
| `GET /api/proposal` | yes | Proposal (for example, storage actions) | `404` while there is no proposal. Storage part: `storage.actions[]` = `{ device: <sid>, text, delete?, resize?, subvol? }`, `text` translated by Agama (`agama-utils/src/api/proposal.rs`, `web/src/openapi/proposal/storage.ts`). It also echoes the configured root password in plain text (`users.root.password`, §9.2.1). ✔ |
| `GET /api/private/download_logs` | yes | Download the instance's logs (an archive) | A tar.gz, labelled `content-type: application/x-compressed-tar` and the non-standard `content-encoding: tar.gz`, which Chromium and Firefox pass through unchanged. The `content-disposition` file name is not readable through CORS. ✔ |
| `POST /api/action` | yes | `{"install":null}`, `{"finish":"reboot"\|"poweroff"\|"halt"\|"stop"}`, `{"probe":{"only":[…]}}` | Externally tagged enum (`agama/rust/agama-utils/src/api/action.rs`) |
| `POST /api/private/profile/validate` `{"profile":"<json text>"}` | yes | Validate JSON against the instance's own schema | ✔ |
| `POST /api/private/profile/evaluate` `{"profile":"<jsonnet text>"}` | yes | Evaluate Jsonnet **on the target**, with `hw.libsonnet` (from `lshw -json`) available | Returns the JSON text. `400` with the Jsonnet error. ✔ |
| `GET /login?token=<jwt>` | – | Sets the `agamaToken` cookie on the instance origin and redirects to `/` | Used to open the Agama UI already logged in ✔ |
| `GET /api/ws?token=<jwt>` (WebSocket) | yes (A2) | Event stream (`StageChanged`, `ProgressChanged`, `IssuesChanged`, …). The only source of live updates. | See §2.4 ✔ |
| `GET /api/terminal/ws?token=<jwt>` (WebSocket) | yes | A root shell on the instance (§7.11) | Each connection starts a new `bash` on a pty. The token query parameter is accepted on every WebSocket handshake, as for `/api/ws`. A plain `GET` answers `400`; an Agama without the terminal answers `404` (`agama-server/src/terminal/web.rs`) ✔ |

Status model (`agama/rust/agama-utils/src/api/status.rs`, `progress.rs`):

```ts
type Stage = "configuring" | "installing" | "finished" | "failed"; // unknown values must be tolerated
interface Task { id: number; name: string; description: string; scope: string }
interface Progress { scope: string; size: number; steps: string[]; step: string; index: number } // index is 1-based
interface Status { stage: Stage; tasks: Task[]; progresses: Progress[] }
```

Hardware data available in `GET /api/system` (fields are optional):

| Need | Source | Example (live) |
|---|---|---|
| Model/vendor | `hardware.model` | `"innotek GmbH 1.2"` |
| CPU | `hardware.cpu` (description only, **no core count**) | `"AMD Ryzen 9 7950X3D 16-Core Processor"` |
| RAM | `hardware.memory` (bytes) | `4294967296` |
| Disks | `storage.devices[]` where `class == "drive"`: `name`, `block.size`, `drive.model`, `drive.vendor`, `drive.bus`. Absent until a product is selected (§7.5). | `/dev/sda`, 32 GiB, `VBOX HARDDISK` |
| NICs | `network.devices[]` where `type != "loopback"`: `name`, `type`, `macAddress`, `ipConfig.addresses[]`, `state` | `enp0s3`, ethernet, `192.168.1.113/24` |
| Hostname | `hostname.hostname` (current, usually the transient name), `hostname.static` (set by the user, e.g. via the Agama UI or a profile) | Default: `{"hostname":"agama"}` with no `static`. After renaming in the Agama UI (live test): `{"static":"agama-test","hostname":"agama-test"}` |
| Products | `products[]` (`id`, `name`) | `Tumbleweed`, `MicroOS`, `Slowroll` |

### 2.2 Authentication

* Login is PAM-based, as `root`. The token is a JWT (`exp` = now + 24 h, plus a random `client_id`)
  signed with an instance-specific secret. A token is valid for **every address** of the same
  instance, so switching from the mDNS name to the IP address does not require a new login.
* The server accepts the token either as `Authorization: Bearer <jwt>` or as the `agamaToken`
  cookie.
* The cookie is `HttpOnly` with no `SameSite` or `Secure` attributes, so browsers treat it as
  `SameSite=Lax`. It is **not sent** on cross-site `fetch` from the dashboard (verified ✔:
  `credentials:"include"` fails). **The dashboard must use the Bearer header.**

### 2.3 CORS (`inst.cors=<origin>`)

* The `inst.cors=<origin>` boot option becomes `agama-web-server --enable-cors <origin>`. Only the
  **last** `inst.cors=` value is used, and it must be **exactly one** origin or `*`
  (`agama/rust/share/agama-web-server.service`).
* Users must boot with the **exact dashboard origin** (`inst.cors=https://<owner>.github.io`). `*`
  lets any web site use the instance's API and is meant mainly for testing (§4.1, §7.1.2). The
  checks below used `*` only because the test page ran from `http://localhost`.
* Server behaviour with A1 (`agama/rust/agama-server/src/web/service.rs`):
  `Access-Control-Allow-Origin: <origin>|*`, `Allow-Methods: *`, and an **explicit header list**
  `Allow-Headers: authorization,content-type,accept-language` ✔. It does not send
  `Allow-Credentials` or `Expose-Headers`. (Before A1 it sent `Allow-Headers: *`. Older wording of
  the Fetch standard excludes `Authorization` from that wildcard, so a stricter browser could
  reject it.)
* ✔ **Verified in Chromium 157 and Firefox 153.7 ESR** (headless, dashboard served from
  `http://localhost`, 2026-12-03, §13.4):
  * cross-origin `POST /api/auth` with a JSON body succeeds;
  * `GET /api/status` and `GET /api/auth` with `Authorization: Bearer` succeed;
  * a `POST` with `Authorization`, `Content-Type: application/json` and a non-safelisted
    `Accept-Language` value succeeds.
* **Consequence:** a request carrying any other non-safelisted header (for example `X-Request-Id`)
  fails its preflight with a network error (verified ✔ with `X-Foo`). The dashboard must not send
  such headers (§5.4).
* `inst.cors` exists only in recent v2-based Agama, so a working cross-origin connection already
  implies API v2 (§7.4.1). The `X-API-Version` response header cannot be read cross-origin anyway,
  because it is not exposed.
* Since browsers do not reveal *why* a request failed, the dashboard tells failure causes apart
  with an opaque probe (§7.2.3).

### 2.4 WebSocket

* `/api/ws` sits behind the auth middleware. Browsers cannot set headers on a WebSocket, and they
  do not send the Lax cookie cross-site. So before A2 the dashboard could not use the WebSocket at
  all.
* With A2, the token is accepted as a query parameter: `wss://<host>/api/ws?token=<jwt>`. ✔
  Verified in Chromium and Firefox (2026-12-03, §13.4):
  * a valid token upgrades (`101`) and events arrive;
  * a missing, malformed or tampered token returns `401`, and the browser reports an error before
    `open`;
  * `Authorization: Bearer` still works, for non-browser clients;
  * `?token=` is accepted **only** on `/api/ws`. REST endpoints still require the header
    (`GET /api/status?token=…` → `401`);
  * a token sent as `Sec-WebSocket-Protocol` is **not** accepted, so the dashboard uses only the
    query parameter.
* Messages are JSON text frames with a `type` field (`agama-utils/src/api/event.rs`).
  * Observed after a config change: `TaskAdded`, `TaskStarted`, `TaskFinished`, `ProposalChanged`.
    A single `PATCH /api/config` produced 34 events, so the client must coalesce them (§7.7.3).
  * Most events carry a `scope`. `QuestionAdded`/`QuestionAnswered` carry `id`. The events that
    change `GET /api/status` carry everything needed to update it (recorded ✔):

    | Event | Payload | Effect on the status |
    |---|---|---|
    | `StageChanged` | `stage` | sets `stage` |
    | `TaskAdded` | `task: { id, name, description, scope }` | adds the task |
    | `TaskStarted` | `task` | none |
    | `TaskFinished` | `task`, `remaining` | removes the task with that `id` |
    | `ProgressChanged` | `progress: { scope, size, steps?, step, index }` (the full progress) | replaces the progress with that `scope` in place, or appends it |
    | `ProgressFinished` | `scope` | removes the progress with that `scope` |

    Applying the events of a recorded installation (1756 events) in this way reproduced all 146
    `GET /api/status` snapshots polled during it. The order of `tasks[]` in the REST answer is
    arbitrary (it differs from the order of `TaskAdded`), so tasks are identified by `id` only.
  * Volume: a full installation sent 1756 events in 573 s, 1723 of them `ProgressChanged` from
    software installation, peaking at **28 events/s**.
  * The s390-only `DASDFormatChanged` and `DASDFormatFinished` are ignored by the dashboard.
* Server behaviour (`agama-server/src/web/ws.rs`), from the source:
  * **The token is checked only at the handshake.** An open socket keeps delivering events after
    the token has expired. The dashboard handles expiry itself (§7.7.3).
  * Messages from the client are read and ignored.
  * If a client falls more than 256 events behind (`EVENTS_CAPACITY`), the server closes its
    socket. That is handled like any other disconnect: reconnect and resync.
  * The server sends no pings (verified ✔, §7.7.3).
  * **A finish action closes the socket without a close frame** (recorded ✔): after
    `{"finish": "reboot"}` the TCP connection simply ends. Browsers report close code `1006`
    (`wasClean: false`), the same as for a network failure, and `/api/ping` fails from then on. The
    close code therefore never tells a reboot from a network problem (§7.7.2).
* Design consequence: **the WebSocket is the only update mechanism** (§7.7.3). There is no
  polling. An instance whose `/api/ws` rejects a token that REST accepts is an Agama build without
  A2 and is reported as `agamaTooOld` (§7.2.3).

### 2.5 TLS certificates

* HTTP (port 80) always redirects to HTTPS (`308`). ✔
* If no certificate is provided, the instance generates a **new self-signed certificate on every
  boot**: `CN=<hostname at start>`, SAN `DNS:agama, DNS:agama.local`, valid for one year. ✔
* A browser fails every `fetch` to an untrusted certificate with a generic `TypeError`, and offers
  no API to accept one. The user must open the instance URL in a tab and accept the warning once.
  This is needed **per host name or IP and per certificate**, so again after every reboot of the
  instance. Trusting `agama.local` does **not** make the IP address trusted.
* ✔ **Verified in Chromium 157 and Firefox 153.7 ESR** (2026-12-03, no certificate-ignoring flags,
  §13.4). Before acceptance, every cross-origin request fails. After the user proceeds through the
  browser's warning page for `https://<instance>/api/ping` once, the dashboard on another origin can
  use the instance fully:
  * cross-origin `fetch`, including the Bearer and preflighted requests;
  * the `wss://…/api/ws?token=` event stream.

  So the certificate flow of §7.2.2 is sufficient for both REST and WebSocket.

### 2.6 mDNS / Avahi

* The live image runs `avahi-daemon`. The host name defaults to `agama` (unless set by `hostname=`
  or DHCP). When names conflict, Avahi picks `agama-2`, `agama-3`, …, hence the URL suggestion rule
  (§7.1.3).
* The service is announced as `_https._tcp`, subtype `_agama._sub._https._tcp`
  (`agama/live/live-root/etc/avahi/services/agama.service`). **Bug:** the announced port is `433`
  instead of `443` (see A4).
* Browsers cannot browse mDNS. `*.local` names only resolve if the operator's OS resolves mDNS
  (nss-mdns, macOS, Windows 10+).
* The actual Avahi name (for example `agama-2.local` after a conflict) is **not** in the Agama API.
  Only the host name is (`hostname.hostname`).
* Automatic discovery from the browser alone is impossible: probing `agama-N.local` fails on the
  untrusted certificate exactly as it would for a missing host. Discovery therefore needs a helper
  that browses mDNS: the **Agama discovery server**, a small program the operator runs on their own
  computer (§7.9). (Agama change A3, a connected instance browsing Avahi on behalf of the
  dashboard, would need a newer Agama and an instance added first. It is not used.)

### 2.7 Embedding the Agama UI

* **Decision: the Agama UI is only opened in a new tab**, via `/login?token=`, which logs the user
  in automatically. ✔ Embedding is out of scope.
* Background: the Agama UI authenticates with the `agamaToken` cookie. In a cross-site iframe that
  cookie is third-party and Lax, so it is not sent, and an embedded UI could not stay logged in.

---

## 3. Required and proposed Agama changes

**A1 and A2 are required.** The dashboard supports only Agama builds that include both (with
`inst.cors`). Both are **done** and verified in Chromium and Firefox (§2.3, §2.4, §13.4). The
dashboard treats them as available Agama features and plans no further work on them. Older builds
are detected and rejected (`agamaTooOld`). Their functionality is not reduced: they are not
supported at all.

A3–A5 are optional improvements. The dashboard detects them at runtime and must never depend on a
version number (the `X-API-Version` header is not readable cross-origin anyway, §2.3). Implementing
them in Agama is **out of scope for the first iteration** of this project:

* A3 and A5 may be proposed upstream later.
* A4 is fixed upstream separately, in parallel.

In the first iteration the dashboard shows the CPU count when `/api/system` provides it (A5), and it
always uses port 443 (A4). Discovery does not use A3: the discovery server finds instances without
any Agama change (§7.9).

| ID | Change | Priority | Without it |
|---|---|---|---|
| **A1** | CORS layer: list allowed request headers explicitly (`authorization`, `content-type`, `accept-language`) instead of `*`. | **Required. Done** (explicit list, verified §2.3). | Not supported. A browser that excludes `Authorization` from the `*` wildcard fails every authenticated request (`agamaTooOld`). In Chromium and Firefox the build is caught by the A2 check instead. |
| **A2** | WebSocket authentication usable from browsers: accept the token as `GET /api/ws?token=<jwt>`, validated like the Bearer header, on `/api/ws` only. Tokens in URLs are not written to request logs. | **Required. Done** (query parameter, verified §2.4; the token is not logged). `Sec-WebSocket-Protocol` is not supported. | Not supported (`agamaTooOld`). There is no polling fallback. |
| **A3** | Discovery endpoint, e.g. `GET /api/private/discovery` (authenticated). Runs `avahi-browse -t -r -p _agama._sub._https._tcp` (or uses the Avahi D-Bus API) and returns `[{ "name": "agama-2", "host": "agama-2.local", "addresses": ["192.168.1.120", "fe80::…"], "port": 443 }]`. It could also return the instance's own Avahi host name (fixes "actual mDNS name unknown"). | Not used | Not needed: the discovery server (§7.9) finds instances instead. A3 could be added later as a second source. |
| **A4** | Fix the Avahi service port `433` → `443` in `live/live-root/etc/avahi/services/agama.service`. | High (one-line bug fix) | Discovered entries would carry the wrong port. The discovery server ignores an announced 433 in its `url`, and the dashboard uses that (§7.9.2). |
| **A5** | Optional: add the CPU count (cores/threads) to `hardware` in `/api/system`. | Low | Only the CPU description is shown. |

Detection:

| Capability | Detection |
|---|---|
| Minimum version: A1 and A2 | Part of the connection diagnosis (§7.2.3, steps 4–5), after every probe with a token and after every login. `GET /api/auth` with Bearer must succeed (A1 in strict browsers), and then `wss://<host>/api/ws?token=…` must open (A2). If either fails with the same, valid token, the state is `agamaTooOld`. |

---

## 4. Deployment and runtime environment

### 4.1 Hosting

* **Primary deployment: GitHub Pages**, e.g. `https://<owner>.github.io/agama-dashboard/`. A GitHub
  Actions workflow builds `dist/` and publishes it with `actions/deploy-pages` on every push to
  `main`.
* Build output: a `dist/` directory with `index.html` and hashed assets. Asset paths must be relative
  (`base: "./"`) so the dashboard works from the repository sub-path. It also works on any other
  static HTTP(S) server (`npm run preview`, nginx, an internal web server) for development or
  air-gapped use.
* **Origin vs. path:** the browser origin of a GitHub Pages site is `https://<owner>.github.io`.
  The repository path is not part of it. So users boot instances with
  `inst.cors=https://<owner>.github.io`. Note that this allows every Pages site of that owner, which
  is acceptable but worth stating in the docs. A custom domain for Pages would give a dedicated
  origin.
* **`inst.cors=*` is for testing only.** The UI and docs always show the real origin
  (`window.location.origin`) as the value to use. `*` is mentioned only as a discouraged
  alternative (§7.1.2).
* `file://` is **not supported**: its origin is `null`, Agama cannot allow it, and `localStorage`
  is unreliable. If `location.protocol === "file:"`, the app shows a blocking explanation.
* **Local Network Access:** a public HTTPS site (GitHub Pages) talking to private IPs and `*.local`
  names triggers the browser's local-network permission. Recent Chrome shows a one-time "Allow
  access to devices on your local network" prompt for the dashboard origin, and requests fail until
  it is granted.
  * The dashboard queries the permission where the Permissions API supports it
    (`navigator.permissions.query({ name: "local-network-access" })`, wrapped in try/catch because
    the name is not available everywhere).
  * If the state is `denied`, it shows a blocking banner explaining how to re-enable it in the site
    settings. If the state is `prompt`, the Add wizard explains that the browser will ask.
  * A denied permission looks like `unreachableOrUntrusted` to `fetch`. The diagnosis (§7.2.3)
    therefore checks the permission state first.
  * Other browsers are rolling out similar restrictions. The docs must describe the prompt.
* An `https://` dashboard talking to `https://` instances raises no mixed-content issue. Agama
  never serves the API over plain HTTP.

### 4.2 Supported browsers

The latest two versions of Chrome/Chromium/Edge and Firefox (including the current ESR), desktop.
Both are verified to work with Agama including A1 and A2 (§2.3, §2.4). Safari is best-effort and
untested. Thanks to A1's explicit header list it no longer depends on how a browser treats the `*`
wildcard.

---

## 5. Architecture

### 5.1 Overview

```
┌──────────────────────────────── Browser ─────────────────────────────────┐
│  React + PatternFly UI                                                   │
│   ├─ Instances page ─┐   ┌─ Profiles page ─┐   ┌─ Settings page ─┐       │
│   │                  ▼   ▼                 ▼   ▼                 │       │
│  State layer (TanStack Query for server state, Zustand stores for local) │
│   ├─ InstanceRegistry  ├─ ProfileStore  ├─ CredentialVault  ├─ Settings  │
│   ▼                                                                      │
│  AgamaClient (one per instance: fetch + Bearer, timeouts, error mapping) │
│   ├─ ConnectionProbe (ping / opaque probe / cert / CORS diagnosis)       │
│   ├─ EventStream (one WebSocket per instance → query invalidation)       │
│  Persistence: localStorage (versioned) + sessionStorage                  │
└──────────┬─────────────────────────┬──────────────────────────┬──────────┘
           │ HTTPS + CORS, WSS       │                          │
     ┌─────▼─────┐             ┌─────▼─────┐              ┌─────▼─────┐
     │ Agama #1  │             │ Agama #2  │      …       │ Agama #n  │
     └───────────┘             └───────────┘              └───────────┘
```

Optionally, the dashboard also talks to the Agama discovery server on the operator's computer
(`http://localhost:9580`, REST and a WebSocket), which browses mDNS for it (§7.9).

### 5.2 Technology choices

| Concern | Choice | Rationale |
|---|---|---|
| Language | TypeScript 5.x, `strict: true` | Mandated (§1.2) |
| UI | React 18 + PatternFly 6 (`@patternfly/react-core`, `react-table`, `react-icons`, `react-code-editor`), same major versions as Agama (PF 6.7) | Mandated (§1.2), and consistent with Agama |
| Build | Vite | Simple static build. Uses Vite's `?worker` imports for the Monaco workers. |
| Server state | TanStack Query v5 (one query namespace per instance) | Caching, invalidation driven by WebSocket events, retries. Agama uses it too. No `refetchInterval` anywhere. |
| Local state | Zustand with a persistence middleware writing to localStorage | Small, testable |
| Editor | Monaco via `@patternfly/react-code-editor`, **bundled locally** (configure `@monaco-editor/react`'s `loader.config({ monaco })`). By default it loads from a CDN, which is **forbidden** here. Only the JSON language service and the editor worker are bundled: Vite aliases replace Monaco's CSS, HTML and TypeScript services and its LSP client with an empty module, which keeps the lazily loaded editor chunk at about 1.1 MB gzipped. Jsonnet gets a small Monarch tokenizer (highlighting only). | JSON schema validation, syntax highlighting |
| JSON Schema | Bundled copy of Agama's `config.schema.json` for editor hints. Authoritative validation happens on the instance (§7.8.5). | Works offline |
| Routing | `react-router` in hash mode (`#/instances`) | Works on any static server without rewrites |
| Unit tests | Vitest + React Testing Library + MSW (Mock Service Worker) | Fast. MSW mocks the Agama API. |
| E2E tests | Playwright + a mock Agama HTTPS server (§13.3) | Multi-browser, can ignore certificate errors |
| Lint/format | ESLint (typescript-eslint, react-hooks, jsx-a11y) + Prettier | |
| i18n | All UI strings through a `t()` wrapper. Only English ships in v1. | Ready for translation later |

### 5.3 Module layout

```
src/
  main.tsx, App.tsx, router.tsx
  api/
    agamaClient.ts        # typed calls of §2.1, Problem Details parsing, timeouts (AbortController)
    types.ts              # Status, SystemInfo subset, Issue, Question, Problem, …
    probe.ts              # connection diagnosis (§7.2.3)
    probeScheduler.ts     # when probes run (§7.2.1), at most 6 at a time, fast re-probe (§7.2.2)
    localNetwork.ts       # the local-network permission (§4.1)
    eventStream.ts        # one event WebSocket: open with timeout, parse and validate messages (§2.4)
    terminal.ts           # one terminal session: the terminal WebSocket and its frames (§7.11)
    instanceManager.ts    # per instance: logins, event stream, initial sync, status from events,
                          # coalesced refetches, reconnect, liveness, token expiry, addresses (§7.2–§7.7)
    profileCheck.ts       # evaluate Jsonnet, parse, validate, load into an instance (§7.8.5, step 4)
    discovery.ts          # the discovery server client: detection, event stream, reconnect (§7.9)
    discoveryAutoAdd.ts   # adds the instances the discovery server finds (§7.9.2)
  model/
    instance.ts           # Instance, ConnectionState, derived InstanceStatus
    profile.ts            # Profile, format detection, names, bundles
    hardware.ts           # SystemInfo → HardwareSummary
    installation.ts       # install/finish guards, storage summary, step list, aggregate header
    status.ts             # Status + issues → InstanceStatus (§7.4)
    addresses.ts          # URL normalisation, next-free-name suggestion, IP selection
    discovery.ts          # discovered instances: parsing, their addresses, matching, server address
  store/
    instances.ts, connections.ts (runtime state), notifications.ts, profiles.ts, credentials.ts
    (memory only), sessions.ts (sessionStorage or localStorage), settings.ts,
    persistence.ts (versioning/migration)
  components/
    instances/ (InstanceTable, AddInstanceWizard, InstanceDetails (drawer), InstanceStatusCell,
                ConnectionStatus, LoginDialog, InstallDialog, FinishDialog, ProfilesQuickList,
                Discovery (Scan, the discovery server hints), TerminalDialog (§7.11; loaded
                with xterm.js on first use), …)
    profiles/  (ProfilesPage, ProfileDialogs (new, import conflicts, delete), ProfileEditorPage,
                ValidateOnInstanceDialog, useProfileFiles (upload and bundle import),
                LoadProfileDialog (§7.8.5; the editor is loaded lazily),
                editor/ (monaco.ts: bundled Monaco, workers and schema; jsonnet.ts: highlighting;
                         ProfileCodeEditor; MarkerList; monacoUnused.ts: stub for the aliased
                         services))
    settings/  (SettingsPage, KnownPasswords, DiscoverySettings)
    about/     (AboutPage, §8.5)
    common/    (CorsNote, PasswordInput, ProblemDetailsAlert, ConfirmDialog, EmptyStates)
    layout/    (AppLayout, AppearanceSettings, DiscoverySwitch: the masthead)
  utils/ (redact.ts, errors.ts, jwt.ts, limiter.ts, logger.ts, i18n.ts)
  assets/agama/           # bundled copies of Agama's config.schema.json and example profiles,
                          # with their provenance in README.md
  buildInfo.ts            # the build date and commit set by vite.config.ts (§8.5)
  services.tsx            # creates the stores, the query client, the instance manager, the
                          # scheduler and the discovery client, provided via React context
  test/                   # test setup and an in-memory fake Agama (fetch + WebSocket)
tests/e2e/ …, tests/mock-agama/ …, tests/mock-discovery/ …
```

### 5.4 Data flow rules

* Each instance has its own `AgamaClient(baseUrl, getToken)`. The client never reads passwords.
  Only `login(password)` receives one, and it returns a token.
* All requests carry a timeout of 10 s by default (60 s for `profile/evaluate`, `PUT/PATCH config`
  and `action`).
* A request returning `401` marks the session expired. The dashboard attempts silent re-login with
  known passwords (§7.3.2), then moves to `needsLogin`.
* Requests to different instances are independent. A slow or offline instance must never block
  the UI or other instances.
* Requests send only `Authorization`, `Content-Type` and `Accept-Language`, plus headers the browser
  adds itself. Any other custom header fails the CORS preflight against A1's explicit list (§2.3).
  A unit test on `AgamaClient` asserts this.

---

## 6. Data model

```ts
// ---------- Instances (persisted: localStorage "agama-dashboard:v1:instances") ----------
interface Instance {
  id: string;                    // uuid generated by the dashboard
  label?: string;                // user-defined display name; default = current hostname
  addedUrl: string;              // as entered and normalised, e.g. "https://agama.local"
  addresses: InstanceAddress[];  // known addresses, in preference order
  activeAddress: string;         // base URL currently used for API calls
  fingerprint?: string;          // sha256 of the sorted non-loopback MAC addresses, used for dedup
  lastKnown?: {                  // cache so offline instances still show something
    hostname?: string;
    hardware?: HardwareSummary;
    status?: InstanceStatus;
    seenAt: string;              // ISO timestamp
  };
  addedAt: string;
  // Note: there is deliberately no reference to passwords here. Which known password worked for
  // an instance is tracked in memory only (CredentialVault), see §7.3.2.
}

interface InstanceAddress {
  url: string;                   // "https://192.168.1.113" or "https://[fd00::…]" or "https://agama.local"
  kind: "mdns" | "dns" | "ipv4" | "ipv6";
  source: "user" | "system-info" | "discovery";  // "discovery": added from the discovery server (§7.9)
  certTrusted?: boolean;         // last probe result
  lastOkAt?: string;
}

// ---------- Session (sessionStorage by default, see §9.3) ----------
interface InstanceSession { instanceId: string; token: string; expiresAt: number /* from JWT exp */ }

// ---------- Runtime only ----------
type ConnectionState =
  | "unknown" | "probing"
  | "localNetworkDenied"       // the browser's local-network permission is denied (§4.1)
  | "unreachableOrUntrusted"   // the opaque probe failed: certificate not accepted, host down or name not resolvable
  | "corsNotEnabled"           // the opaque probe works but the CORS request fails
  | "notAgama"                 // reachable, but /api/ping does not look like Agama
  | "needsLogin" | "loggingIn" | "loginFailed"
  | "agamaTooOld"              // reachable with CORS, but the build lacks A1 or A2 (§3, §7.2.3)
  | "connected"                // REST works and the event stream (WebSocket) is open
  | "reconnecting"             // was connected, the event stream closed, reconnect in progress (§7.7.3)
  | "stopped";                 // a finish action (reboot/poweroff/halt) was sent and the installer is gone (§7.7.2)

type InstanceStatus =
  | { kind: "busy"; tasks: Task[] }                    // probing or proposal computation running
  | { kind: "notConfigured"; issues: Issue[] }         // stage configuring, issues present
  | { kind: "readyToInstall" }                         // stage configuring, no issues, no tasks
  | { kind: "waitingForInput"; questions: number }     // questions without `answer` (any stage, §2.1)
  | { kind: "installing"; progress: OverallProgress }
  | { kind: "installed" }                              // stage finished
  | { kind: "failed" }                                 // stage failed
  | { kind: "unknownStage"; stage: string };

interface OverallProgress {
  percent: number | null;        // manager index/size, advanced within the step; null if unknown
  step: string;                  // manager step (translated by Agama)
  detail?: string;               // software or storage step, if present
}

interface HardwareSummary {
  model?: string; cpu?: string; memoryBytes?: number;
  disks: { name: string; sizeBytes?: number; model?: string; vendor?: string; bus?: string }[];
  nics:  { name: string; type: string; mac?: string; addresses: string[]; state?: string }[];
}

// ---------- Profiles (persisted: localStorage "agama-dashboard:v1:profiles") ----------
interface Profile {
  id: string;
  name: string;                  // user-defined, unique (case-insensitive) within the library
  description?: string;
  format: "json" | "jsonnet";
  content: string;               // raw text, exactly as edited (comments and formatting preserved)
  createdAt: string; updatedAt: string;
  source?: { fileName?: string };
}

// ---------- Credentials (memory ONLY, never persisted anywhere, see §9.2) ----------
interface KnownPassword { id: string; label: string /* e.g. "Lab default #1" */; secret: string }
// in-memory map instanceId → KnownPassword.id that worked last; lost on reload like the passwords
type PasswordHints = Map<string, string>;

// ---------- Settings (persisted: localStorage "agama-dashboard:v1:settings") ----------
interface Settings {
  autoLogin: boolean;                 // default true: try known passwords
  rememberSessions: "tab" | "browser";// default "tab" (sessionStorage); "browser" means localStorage
  preferIpAddress: boolean;           // default true (§7.2.4)
  confirmBulkActions: boolean;        // default true
  colorScheme: "system" | "light" | "dark";    // default "system": follow the OS (§8.1)
  contrast: "system" | "standard" | "high";    // default "system": follow the OS (§8.1)
  discovery: boolean;                 // default false: look for the discovery server (§7.9.1)
  discoveryChosen: boolean;           // default false: the user switched `discovery` (§7.9.1)
  discoveryAddress: string;           // default "http://localhost:9580"; localhost or 127.0.0.1 only
}
```

Persistence rules:

* All keys are prefixed `agama-dashboard:v1:`. A `schemaVersion` key enables migrations. Unknown
  versions are never overwritten silently: the app shows an error and offers export plus reset.
* Writes are debounced (300 ms). `storage` events keep multiple dashboard tabs in sync.
* Quota errors (`QuotaExceededError`) are shown to the user. Profiles are limited to 1 MiB each.

---

## 7. Functional specification

### 7.1 Adding an instance

#### 7.1.1 Add Instance wizard

The **Add** button opens a PatternFly modal wizard ("Add instance") with these steps:

1. **Address**
   * A text input pre-filled with the **suggested URL** (§7.1.3).
   * Accepted input: `agama.local`, `https://agama.local`, `192.168.1.10`, `https://[fd00::1]`,
     `host:8443`. Normalised to `https://<host>[:port]` with no path. `http://` is rewritten to
     `https://`, since Agama redirects anyway.
   * Validation: syntactically valid host or IP. The URL must not already be registered (comparison
     against all known addresses of all instances).
   * The **CORS note** (§7.1.2) is always visible in this step.
2. **Connection**: the result of the diagnosis (§7.2.3) with its message and actions (§10): the
   certificate trust flow (§7.2.2) for `unreachableOrUntrusted`, the boot parameter for
   `corsNotEnabled`. While the step is shown, the instance is re-probed every 2 s. The wizard
   advances by itself as soon as `/api/ping` works with CORS, so the step is skipped when the first
   probe already succeeds.
3. **Log in** (§7.3). Skipped if a known password works. The user may also choose **Log in later**.
4. **Summary**: the hostname, the shown addresses (§7.2.4) and the status. Finish.

The instance is added to the registry at step 1 completion, so it is not lost if the wizard is
closed. Its state then reflects whatever was not completed. Instances found by the discovery
server are added without the wizard (§7.9.2).

#### 7.1.2 CORS note

Shown in the wizard and in the empty state of the instance list. Content:

> The Agama instance must be booted with the boot parameter
> **`inst.cors=https://<owner>.github.io`**
>
> The value must match this dashboard's origin exactly (scheme, host and port, without any path).
> Only one origin can be specified.

The origin is `window.location.origin`, computed at runtime and never hard-coded. `inst.cors=*` is
not suggested.

A collapsed "How do I add boot parameters?" section expands a list, aligned to the start also in
the centred empty state: edit the boot menu entry with `e` and append the parameter to the `linux`
line; for PXE, append it to the kernel command line; and, for testing only, `inst.cors=*` allows
any origin, which also lets any web site the user visits access the instance's API.

#### 7.1.3 URL suggestion

* The candidates are `https://agama.local`, `https://agama-2.local`, `https://agama-3.local`, and so
  on. (There is no `agama-1`. This matches Avahi's conflict renaming.)
* The suggestion is the first candidate **not used** by any registered instance. A candidate counts
  as used if its host equals the host of any `InstanceAddress.url` of any instance (with any port:
  `https://agama.local:9443` uses `agama.local`), or if `<hostname>.local` of any instance's last
  known host name equals it.
* Implemented as a pure function `suggestNextUrl(instances): string` with unit tests.

#### 7.1.4 Deduplication

After login, the dashboard computes `fingerprint` from the MAC addresses in `GET /api/system`. If
another registered instance has the same fingerprint, the user is asked: "This is the same machine
as *X*. Merge?" Merging keeps the older entry and appends the new address.

#### 7.1.5 Edit and remove

* **Rename**: inline edit of `label`.
* **Addresses**: list the known addresses, add or remove one manually, choose the active one.
* **Remove** (single or bulk) with a confirmation. Removing deletes the instance, its session and
  its in-memory password hint. It does nothing on the machine. The instance is not logged out server-side,
  because the token simply expires.
* An instance the discovery server lists as active cannot be removed while discovery is on: it
  would be added again at once (§7.9.2). In the row menu, Remove is disabled with the reason in its
  tooltip (switch mDNS discovery off at the top to remove it). A bulk Remove removes the other selected instances, and its confirmation says how many
  are kept; it is disabled when all selected instances are listed.

### 7.2 Connectivity, certificates and addresses

#### 7.2.1 Probing

The connection probe runs:

* on add, on dashboard start (for every instance, in parallel, max 6 concurrent),
* on manual **Retry**,
* every 30 s for instances in a non-connected state (except `agamaTooOld`, §7.2.3, and `stopped`,
  §7.7.2),
* when an instance's event stream closes (§7.7.3),
* when the page becomes visible again (`visibilitychange`).

#### 7.2.2 Certificate trust flow

When the state is `unreachableOrUntrusted`:

* The UI shows: "Cannot connect. The instance may be offline, its name may not resolve, or its
  self-signed certificate is not trusted yet." It explains why: Agama generates a new self-signed
  certificate on each boot.
* The button **Open to accept the certificate** opens `<address>/api/ping` in a new tab
  (`window.open(url, "_blank", "noopener")`). After the user accepts the browser warning, the page
  shows `{"status":"success"}`, and the user can close the tab.
* While the wizard or details panel is open, the dashboard re-probes every 2 s for up to 5 min,
  and advances automatically when the probe succeeds.
* The docs mention the alternative for large deployments: deploy a CA-signed certificate to the
  instances (`agama-web-server --cert/--key`, `/etc/agama.d/ssl/`), or import the certificate into
  the OS or browser trust store.

#### 7.2.3 Connection diagnosis algorithm

```
probe(address):
  0. If the local-network permission is known to be "denied" (§4.1) → localNetworkDenied
  1. GET {address}/api/ping, mode "cors", timeout 5 s
     ok and body.status == "success"  → reachable with CORS → step 4
     ok but unexpected body           → notAgama
     network error / timeout          → step 2
  2. GET {address}/api/ping, mode "no-cors", timeout 5 s (opaque response)
     resolves      → TLS and host are fine, CORS is missing → corsNotEnabled
     network error → unreachableOrUntrusted
  3. (none; the browser cannot distinguish an untrusted certificate from an unreachable host)
  4. No session token (or it has expired) → needsLogin (try auto-login, §7.3.2)
     Otherwise: GET {address}/api/auth with Bearer
     200 → step 5
     401 → needsLogin (try auto-login, §7.3.2)
     network error → agamaTooOld (no A1, in a browser that rejects the "*" header wildcard)
  5. Open wss://{host}/api/ws?token=<token>, timeout 5 s; on failure retry once after 1 s
     opens → connected. The socket stays open as the instance's event stream (§7.7.3).
     fails → agamaTooOld (no A2: REST accepted the token, the WebSocket did not)
```

Steps 4–5 also run right after every successful login (§7.3). Each resulting state has a specific,
actionable message and action (table in §10).

`agamaTooOld` is excluded from the periodic 30 s re-probe (§7.2.1), because it does not resolve by
itself. It is checked again on dashboard start, on manual **Retry** and after a new login.

#### 7.2.4 Address resolution: mDNS name and IP address

After an instance is added via a `*.local` name, the dashboard reads the instance's configuration
and prefers its IP address. `.local` names are not stable (below), so the dashboard shows only
the ones the discovery server announces now (§7.9.2) and does not derive one itself.

* After the first successful login through any address, the dashboard reads `GET /api/system` and
  collects:
  * the IP addresses of all non-loopback NICs (`network.devices[].ipConfig.addresses`, with the
    prefix length stripped). Link-local addresses (`169.254/16`, `fe80::/10`) are excluded.
    Candidates are ordered as follows:
    1. IPv4 addresses in the same subnet as the address the user added, if it was an IP;
    2. other IPv4 addresses;
    3. global or ULA IPv6 addresses.
  * Derived addresses keep the **port** of the address the user added (`https://host:8443` →
    `https://192.168.1.113:8443`). Agama listens on 443, so the port
    only matters behind port forwarding and for the mock instances of the tests (§13.3).
  * Addresses the user added are never marked stale or removed by this update.
* For each IP candidate, in order, the dashboard probes `https://<ip>/api/ping`. The first that
  succeeds becomes `activeAddress` if `settings.preferIpAddress` is on. The token stays valid
  (§2.2).
* If an IP is reachable but its certificate is not trusted (`unreachableOrUntrusted`), the
  dashboard keeps using the mDNS address. It shows a non-blocking hint, the link "Trust IP
  address 192.168.1.113" with the same "open to accept" action. Its tooltip (and accessible
  description) gives the reason: "Trust IP address 192.168.1.113 to keep working if the name
  changes". When the user comes back to the dashboard (its tab is visible and focused again), the
  system information is read again, which tests the IPs again: the first that answers becomes
  `activeAddress` and the hint disappears. Otherwise **Refresh** does the same later.
* On every `SystemChanged` event or `system` refresh, the dashboard re-reads the IPs: new IPs are
  appended and old ones that disappeared are marked stale.
* **`.local` names are not stable.** Renaming happens in practice: the default transient name is
  `agama`, and setting a static hostname in the Agama UI changes `hostname.hostname` immediately
  (verified live: `agama` → `agama-test`). Avahi then announces the new `.local` name and the old
  one stops resolving. When the name is taken on the network, Avahi picks another one
  (`agama-2.local`), which may change again after a restart, and the old name may then belong to
  another machine. The host name therefore does not tell the `.local` name, and the dashboard does
  not derive one. That is also why the IP address is preferred. The self-signed certificate keeps
  its SAN `agama`/`agama.local`, so a new name needs its own certificate acceptance (§2.5).
* If the active address stops responding, the dashboard tries the other known addresses before
  declaring the instance unreachable.
* **Display:** the instance row shows the primary line as label or hostname, then a secondary line
  `192.168.1.113 · agama.local` with the active address in bold. A `.local` name is shown only
  while the discovery server announces it for the instance (§7.9.2), also one the dashboard has not
  stored (the instance got a new name), and as "found by the discovery server". With discovery off
  or not available, no `.local` name is shown, also not the one the instance was added with or the
  active one. If no other address is known, the active address is shown. Of the shown addresses,
  the line has the active one and the current (not stale) names and IPv4 addresses. IPv6
  addresses are left out unless active: an installer often has temporary IPv6 privacy addresses,
  which change over time (verified on the test VM: two `fd00::` addresses besides the stable one).
  A tooltip and the details drawer list the shown addresses with their trust and last-seen state.
  Everywhere, the active address comes first, then the others sorted alphabetically by their
  label, with numbers in natural order (`10.0.0.7`, `192.168.1.50`, `192.168.1.104`,
  `agama-2.local`, `agama-10.local`). The filter (§8.2) matches the shown addresses.

### 7.3 Authentication

#### 7.3.1 Manual login

* The login dialog has a password field (`type="password"`, `autocomplete="off"`) with a **reveal
  toggle** (eye icon, PatternFly `InputGroup` + button, `aria-label="Show password"` / `"Hide
  password"`, `aria-pressed`). This is the one allowed exception to "passwords are never displayed"
  (§9.2): it shows only what the user is typing, in that input, while the user explicitly asks. It
  is hidden by default, and resets to hidden when the dialog closes or the form is submitted. The
  form is not a `<form>` submission with a
  username, which discourages browser password managers from offering to save it (§9.2).
* Option: "Add to known passwords for this session" (§7.3.2), checked by default.
* `POST /api/auth`. `200` stores the token (§9.3); `401` shows "Wrong password". Other errors are
  shown as Problem Details.
* The dialog is opened for one instance: **Log in** in its Status cell or its row menu.
* **No bulk login:** a password added to the known passwords is tried automatically on the other
  instances that need a login (§7.3.2), so one login logs in every instance with the same
  password. (A toolbar **Log in…** for the selected instances was removed as redundant.)
* Logout (`DELETE /api/auth`, best effort) discards the session locally.

#### 7.3.2 Known passwords and automatic login

* **Settings → Known passwords** manages an ordered list of `KnownPassword` entries. Each has a
  label and a secret. They can be relabelled, reordered or deleted, but not viewed.
* **Add password** opens a dialog with the password field (focused, with the same reveal toggle
  while typing) and an optional label (default "Password n"). **Add** (or Enter in the password
  field) adds it and closes the dialog; **Cancel** adds nothing. The field goes away with the
  dialog, and a saved secret is never shown again.
* Known passwords are kept **in memory only** and are lost when the page is reloaded or closed
  (§9.2). If the list is empty and some instances need login, for example after a reload, a banner
  appears: "Enter the known passwords to log in automatically" → **Enter passwords**, which opens the settings with the Add password dialog.
* When an instance needs login and `autoLogin` is on, the dashboard tries the known passwords:
  1. first the one that last worked for this instance (in-memory `PasswordHints`), if any;
  2. then the rest in list order.
  It stops at the first success and records the password id in `PasswordHints`.
* Attempts are **sequential per instance** (max 5 passwords per instance per attempt cycle), with
  at most 4 instances in parallel. PAM failures can be slow, and the instances may log failed
  attempts.
* If all fail: `loginFailed`. No retry until the user acts or the known-password list changes.
* Token expiry: the JWT `exp` is decoded locally (no signature check needed). Five minutes before
  expiry, the dashboard silently re-logs in with known passwords if possible. Otherwise it shows an
  "expires soon" badge.

### 7.4 Instance status

`InstanceStatus` is derived from `/api/status`, `/api/issues` and `/api/questions`, evaluated in
this order:

| # | Condition | Status | Badge (PatternFly Label) |
|---|---|---|---|
| 1 | Connection state ≠ `connected` and ≠ `reconnecting` | the connection state is shown instead (§10) | grey / red |
| 1a | Connection state `reconnecting` | the last derived status (rows 2–9), greyed out, plus a "Reconnecting…" label | as below, greyed |
| 2 | pending questions (`questions.filter(q => !q.answer).length > 0`, §2.1) | Waiting for input (n) | orange, with an "Open UI" action |
| 3 | `stage == "installing"` | Installing nn % – step | blue + progress bar, with the current detail (e.g. the package) below it. It fills the Status column, at least 16rem wide; its texts are truncated with an ellipsis (in full on hover) and never size the column, so the column does not change its width with every package. |
| 4 | `stage == "finished"` | Installed | green. In the instance list the text is a link to a menu of the finish actions (Reboot…, Power off…, Halt…), each with the confirmation of §7.7.2, like the row actions; not while reconnecting. |
| 5 | `stage == "failed"` | Installation failed | red |
| 6 | `stage == "configuring"` and `tasks.length > 0` | Busy – `tasks[0].description` (for example "Probing storage") | blue spinner |
| 6a | `stage == "configuring"` and an issue with `class == "noProduct"` (scope `manager`, reported by Agama while no product is selected; matched by the class, the description is translated) | Product not selected | info status (PatternFly `status="info"`). The other issues are not listed: most of them follow from the missing product. Install… is disabled with "No product is selected". |
| 7 | `stage == "configuring"` and `issues.length > 0` | Not configured (n issues) | orange. "n issues" is a link to a popover that lists the issue descriptions grouped by scope. |
| 8 | `stage == "configuring"`, no issues, no tasks | Ready to install | green outline. In the instance list the text is a link (like "n issues" in row 7; tooltip "Install…") that opens the Install confirmation for that instance (§7.7.1), like the row action; not while reconnecting. |
| 9 | anything else | Unknown stage "x" | grey |

**Overall progress** while installing: take `progresses.find(p => p.scope === "manager")`, then
`step = manager.step`. The `detail` is the `step` of the `software` or `storage` progress, if
present (`software` first). This mirrors the Agama UI
(`agama/web/src/components/core/ProgressReport.tsx`), except the percentage: that progress also
advances it within the manager step, so it rises steadily while the packages are installed instead
of standing at 33 % until the step ends: `percent = round((index - 1 + f) / size * 100)` with
`f = (sub.index - 1) / sub.size` of the `software` or `storage` progress (0 without one, clamped to
0…1), and 100 % when finished. If there is no manager progress, use an indeterminate progress bar.

#### 7.4.1 API version

**No version number is checked.** The `inst.cors` boot option was added to Agama recently
(changelog of 2026-11-18, after Agama 25), and only to the HTTP API v2 server. So any instance the
dashboard can reach cross-origin necessarily implements API v2. The minimum supported build is the
one that also includes A1 and A2 (§3). It is detected by behaviour (§7.2.3, step 5).

* An Agama without `inst.cors` support has no CORS at all. It shows up as `corsNotEnabled`
  (§7.2.3), whose message therefore also says the Agama version may be too old (§10).
* An Agama with `inst.cors` but without A1 and A2 shows up as `agamaTooOld`.
* Unknown `stage` values, task scopes and event types must still be tolerated, as required by
  Agama's `API-COMPATIBILITY-POLICY.md`, so newer v2 servers keep working.
* A response with an unexpected shape (failed runtime type guard) is reported as a generic API
  error for that request ("Unexpected response from instance"). It is not a dedicated connection
  state.

### 7.5 Hardware summary

Built from `GET /api/system` once after login, on **Refresh**, and on `SystemChanged` events. The
pure function `toHardwareSummary(system)` follows the mapping in §2.1.

* **Instance table:** one **Hardware** column lists, one per line with the term on the left:
  Model · CPU (cut with an ellipsis, at least 8rem wide, the full name on hover) · RAM (binary
  units, `4 GiB`) · Disks (`1 × 32 GiB`, or `3 disks: 2 × 512 GiB, 1 × 1 TiB`) · Network (the
  interfaces by type, in order of appearance, the type with a capital first letter:
  `1 × Ethernet`, `2 × Ethernet, 1 × Wireless`).
  Without any hardware data (never connected) the cell shows "–".
* **Details drawer:** per disk name, size, vendor/model and bus; per NIC name, type (capitalised,
  `Ethernet`), MAC, IP addresses and state; plus the full CPU string.
* Missing fields show "–". The last summary is cached in `lastKnown` and shown greyed out when the
  instance is offline.
* **Disks before a product is selected:** Agama probes storage only after product selection, so
  `/api/system` has no `storage` on a fresh instance (§2.1). The Disks line then shows an info
  icon (ⓘ) with the tooltip "Disks are detected after a product is selected" (also as
  screen-reader text). The `SystemChanged` event that
  follows product selection refetches the system (§7.7.3), which fills it in.

### 7.6 Opening the Agama web UI

* **Open in new tab** (the only mode): `window.open("<activeAddress>/login?token=<token>", "_blank",
  "noopener,noreferrer")`. Agama sets its cookie and redirects to `/` already logged in (§2.1).
  Without a token, open `<activeAddress>/`.
  * Note: the token appears in that tab's URL only for the redirect. It is never logged by the
    dashboard. This is acceptable because the token is not the password and expires in 24 h.
* Entry points: **Open UI** in the row menu, and a monitor icon right of the instance name in the
  Instance column (tooltip "Open UI in a new tab", accessible name "Open UI of <name> in a new
  tab").
* Embedding the Agama UI in an iframe is out of scope (§2.7).
* A shell on the instance opens in the dashboard's own terminal window instead (§7.11).

### 7.7 Installation

#### 7.7.1 Starting

* The **Install** action is enabled only when the status is `readyToInstall`. Otherwise its tooltip
  explains why (issues, busy, not logged in, …).
* The confirmation dialog (destructive, PatternFly `variant="warning"`) shows for each selected
  instance:
  * label, address and selected product (`config.product.id` → `products[].name`);
  * a **storage summary** from `GET /api/proposal` (shape in §2.1):
    * the destructive actions are `storage.actions[]` entries with `delete: true` and no
      `subvol: true` (deleting a Btrfs subvolume of a filesystem that is being recreated anyway is
      noise). They are listed with Agama's translated `text`, for example "Delete partition
      /dev/sda2 (10 GiB)";
    * the affected disks are found by looking up each action's `device` (a storage SID) in the
      device tree of `GET /api/system` (`storage.devices[]`):
      * a match on a drive itself, on one of its nested `partitions[]`, or on a `filesystem.sid`
        inside them maps to that drive;
      * a logical volume maps through its volume group's `physicalVolumes` to their drives.

      They are shown as "All data on the following devices may be lost: /dev/sda (32 GiB) …". An
      action whose SID is not found (for example a device that exists only in the proposal) is
      still listed by its `text`;
    * `resize: true` actions are listed separately as "Will be shrunk";
    * if there is no proposal (`404`) or no `storage` part, the dialog says "No storage changes
      planned". Install is still allowed, because Agama's own issues already block an incomplete
      configuration.
* To confirm, the user must type the number of instances when more than one is selected (for
  example "3"), or click **Install** for a single instance.
* Request: `POST /api/action {"install": null}`. Progress then arrives through the instance's
  event stream (§7.7.3).
* **Bulk install:** only instances that are `readyToInstall` are included. The others are listed as
  "skipped" with the reason.
* At most 4 install requests are in flight. If all are accepted, the dialog closes and a toast
  confirms the start. If an instance rejects the request, the dialog stays open with its Problem
  Details next to that instance.
* Entry points: **Install…** in the toolbar (the selection) and in the row menu (disabled, with the
  reason as tooltip, unless `readyToInstall`), and **Install now…** in the Load dialog (§7.8.5).

#### 7.7.2 Monitoring progress

* The instance row shows a PatternFly `Progress` component with the percentage and step text, plus
  the detail text in small type.
* An aggregate header ("2 installing · 1 installed · 1 failed") summarises all instances.
* `failed`: a red badge, with links to **Open UI** and **Download logs**
  (`GET /api/private/download_logs`, saved as a file via a Blob, for convenience). The file is
  named `agama-logs-<host>.tar.gz`, because Agama's own file name is not readable through CORS
  (§2.1). Download logs is also in the row menu of every connected instance.
* `finished`: the actions are **Reboot**, **Power off** and **Halt**, sent as
  `POST /api/action {"finish": "reboot"|"poweroff"|"halt"}` after confirmation. Bulk finish is
  supported (the toolbar's "More actions" menu); instances that have not finished are skipped. A
  bulk finish skips the confirmation when "Confirm bulk actions" is off (§7.10).
* The flag below is set before the request is sent. A request that gets no answer (network error
  or timeout: the installer may go away first) counts as sent; an HTTP error clears the flag
  again.
* **After a finish action** the installer goes away. The dashboard keeps an in-memory
  `finishRequested` flag per instance (with the action). When the event stream then closes (with
  code `1006`, because Agama sends no close frame, §2.4), and the probe that follows does not return
  `connected`, the state becomes **`stopped`** instead of an error state. The decision rests on the
  flag and the probe, never on the close code:
  * it is shown as "Rebooted (installer no longer running)", "Powered off" or "Halted", according
    to the action;
  * it is excluded from the periodic re-probe (§7.2.1). **Retry** clears the flag and probes again,
    for example when the machine was booted into the installer once more. **Remove** removes the
    instance;
  * the flag is lost on reload. After a reload such an instance simply shows its normal probe
    result (usually `unreachableOrUntrusted`).

#### 7.7.3 Live updates (WebSocket only)

The WebSocket (A2, §2.4) is the **only** update mechanism. There is no status polling and no
polling fallback. TanStack Query uses no `refetchInterval`.

* **One socket per connected instance**: `wss://<activeAddress host>/api/ws?token=<token>`. It is
  opened by the connection diagnosis (§7.2.3, step 5) and stays open while the tab is open,
  including while it is hidden. Events are cheap, and nothing needs refreshing when the tab returns.
* **Initial sync:** once the socket is open, the dashboard fetches `GET /api/status`,
  `/api/issues` and `/api/questions` (and `/api/system` after a login). The socket opens **before**
  these fetches, so no event between the fetch and the subscription is lost.
* **Status from event payloads:** the status is **not refetched** on events. The status events
  carry the full change (§2.4), so a pure reducer `applyStatusEvent(status, event)` updates the
  cached status (`queryClient.setQueryData`) as in the §2.4 table. Tasks are keyed by `id` and
  progresses by `scope`, so every operation is idempotent. This keeps an installation at 28
  events/s from causing any requests.
  * While the initial status fetch is in flight, status events are buffered. When the snapshot
    arrives, the buffered events are applied on top of it in arrival order. An event that the
    snapshot already reflects is then applied a second time, which is harmless because the
    operations are idempotent and replaying them in order ends in the latest state.
  * The status is fetched again only by an initial sync, which follows every (re)open of the
    socket. Any drift is therefore corrected at the latest on a reconnect.
  * Status updates are rendered at most every 250 ms (the coalescing window below), so bursts do
    not re-render the table for every event.
* **Event → query invalidation** (everything except the status):
  * `StageChanged`, `ProgressChanged`, `ProgressFinished`, `TaskAdded`, `TaskStarted` and
    `TaskFinished` update the status in place (above), and cause no request;
  * `IssuesChanged` invalidates issues;
  * `QuestionAdded` and `QuestionAnswered` invalidate questions;
  * `SystemChanged` invalidates system and hardware (and triggers the address update, §7.2.4);
  * `ConfigChanged` and `ProposalChanged` invalidate config and proposal;
  * `DASDFormatChanged`, `DASDFormatFinished` (s390 only) and unknown event types are ignored
    (§7.4.1). Messages that are not valid JSON are ignored and counted in a debug log.
* **Coalescing:** events come in bursts (34 events for one config change, 28 events/s during an
  installation, §2.4). Invalidations are collected per instance and query and flushed at most every
  250 ms, so a burst causes at most one refetch per query. Refetches respect the limits of §7.7.4.
* **Disconnect and reconnect:** when the socket closes (any close code, or an error):
  1. the state becomes `reconnecting`, and the last data stays visible, greyed out and marked
     stale;
  2. the dashboard runs the probe (§7.2.3). It decides the outcome:
     * `connected`: the socket is open again; run the initial sync, because events may have been
       missed;
     * `needsLogin`: the token expired or the instance was restarted with a new secret, so the
       login flow of §7.3.2 runs;
     * `unreachableOrUntrusted` (the instance does not answer): the other known addresses are
       tried first (§7.2.4). If none answers, the state **stays `reconnecting`** and the next
       attempt is scheduled (step 3);
     * any other state is shown at once, or as `stopped` after a finish action (§7.7.2);
  3. attempts repeat with exponential back-off: 1 s, 2 s, 4 s, 8 s, 16 s and 30 s after the
     disconnect, about one minute in total. If the instance still does not answer after the last
     one, it shows `unreachableOrUntrusted`, and the periodic probe every 30 s (§7.2.1) takes
     over. A short outage such as a network glitch is therefore never shown as an error.
  Reconnects always use the current token. A token refreshed by a silent re-login (§7.3.2) does
  not require reopening a socket that is still open, because the server checks the token only at
  the handshake (§2.4).
* **Socket lifecycle.** The dashboard closes the socket itself (and does not reconnect) when:
  * the **token expires** without a renewed token (`exp` reached, §7.3.2). The server would keep
    the socket open, but every refetch would fail, so the state becomes `needsLogin`;
  * the user **logs out** (§7.3.1) or **removes** the instance (§7.1.5);
  * the **active address changes** (§7.2.4, for example from the mDNS name to the IP, or chosen
    manually). The socket is reopened on the new address, followed by an initial sync. The old one
    is closed only after the new one is open.

  There is never more than one socket per instance. Sockets of instances that are not `connected`
  or `reconnecting` are closed.
* **Liveness check:** Agama sends no WebSocket pings or keepalive messages (verified ✔: no frames
  at all for 90 s on an idle instance). A browser therefore does not notice a connection that died
  without a TCP close (power loss, cable pulled, VM reset) until the OS times it out. So, for each
  connected instance, the dashboard sends `GET /api/ping` (no auth, 20 bytes) every 60 s with a 5 s
  timeout. A dead connection is therefore noticed within about 65 s. On failure it closes the socket and continues as on a disconnect. This check fetches no
  status data and never updates the UI by itself. It only detects dead connections.

#### 7.7.4 Load and concurrency limits

At most 6 requests are in flight per instance and 24 in total. Event-driven refetches count toward
these limits. `GET /api/system` (about 80 kB) is fetched only after login, on **Refresh** and on
`SystemChanged`.

#### 7.7.5 Questions

Pending questions (entries of `GET /api/questions` without `answer`, §2.1) appear as a "Waiting for
input" status with a count. Answered ones are never shown or counted. The
popover shows the question texts (translated by Agama) and an **Open UI** button. Answering in the
dashboard is out of scope for v1.

### 7.8 Auto-installation profiles

#### 7.8.1 Library

The **Profiles** page is a PatternFly table (or a card view toggle) with these columns: Name ·
Format (JSON or Jsonnet) · Size · Description · Last modified · Actions (Edit, Duplicate, Export,
Load into… (M4), Delete).

* Search by name, in the toolbar after the actions; while searching, "Displaying X of Y
  profiles" is shown right of the field, as on the Instances page (§8.2).
* The toolbar shows, at its right end, the size of all profiles and, when the browser storage
  quota can be measured, their share of it and the free space: "Used 1.2 MiB (24%), free 3.8
  MiB". Browsers do not report the localStorage quota, so it is measured once per page load,
  after the page is shown: test values of growing length are written under a temporary key until
  the browser refuses one (about 100 ms; 1 KiB precision), then removed. Free = quota −
  everything this origin stores (instances, settings and the profiles as they will be saved),
  counted in characters as browsers do (≈ bytes for ASCII). The percentage is the profiles' size
  of the quota, rounded up so stored profiles never show 0%. Chromium and Firefox give 5 MiB.
* Every column except Actions is sortable; Size sorts by the size in bytes, not by the formatted
  text. Equal values keep the name order.
* Bulk delete with confirmation.
* Profiles are stored in localStorage (§6). Content is kept verbatim.

#### 7.8.2 Creating

* **New profile**: a name (required, unique), the format, and an optional starting point:
  * *Empty* (`{}` or a Jsonnet skeleton);
  * *Minimal Tumbleweed example* and *Jsonnet example*, copied from
    `agama/rust/share/examples/profile_tw_minimal.json` and `profile.jsonnet` and bundled with the
    app. The Jsonnet example is changed to choose MicroOS only below 1 GB of memory (8 GB in
    Agama's), the `base` pattern instead of `gnome` when the biggest disk is smaller than 5 GB, and
    partitions for the disk (`{"search": "*", "deleteIfNeeded": true}` and
    `{"generate": "default"}`): without them Agama reports that `/` is missing and that no storage
    setup can be calculated (`src/assets/agama/README.md`);
  * *From instance*: `GET /api/config` of a connected instance, pretty-printed. This lets the user
    configure one machine in the Agama UI and clone the result.
* **Upload**: a file picker, or drag & drop of files onto the Profiles page (multiple files
  allowed).
  * `.json` → JSON; `.jsonnet`/`.libsonnet` → Jsonnet; other extensions are sniffed (`JSON.parse`
    succeeds → JSON, else Jsonnet).
  * **AutoYaST is not supported** (decision). An `.xml` file, or any content starting with
    `<?xml`/`<profile`, is rejected with the hint: "AutoYaST profiles are not supported. Convert it
    first, e.g. on a running Agama: `agama config generate profile.xml > profile.json`, then upload
    the JSON." Agama's `/api/private/profile/autoyast` endpoint is not used.
  * The name defaults to the file name, extension included (`lab.json`; any directory part is
    dropped), with ` (2)` appended on collision.
  * "Last modified" (`updatedAt`) is the file's modification date, as the browser reports it;
    `createdAt` is the time of the upload.
  * An uploaded `.json` file that is a profile bundle (below) is imported as a bundle.
* **Import/export of the library**: export all (or selected) profiles as a single
  `agama-dashboard-profiles.json` bundle `{ version: 1, profiles: Profile[] }`. Importing such a
  bundle merges it, and asks per conflict: keep both, replace or skip. Single-profile export
  downloads the raw content named after the profile, plus the format's extension unless the name
  already ends with one that fits (`.json`; `.jsonnet` or `.libsonnet`): an uploaded `lab.json` is
  exported as `lab.json`, not `lab.json.json`.

#### 7.8.3 Editing

* A full-page editor (`@patternfly/react-code-editor`) with:
  * JSON or Jsonnet syntax highlighting;
  * for JSON, Monaco JSON-schema validation and completion from the bundled `config.schema.json`;
  * an inline markers list;
  * Monaco's context menu in the page rather than in a shadow DOM (`useShadowDOM: false`), so that
    it gets the theme's colors (CSS variables of the page, light or dark) instead of being
    transparent; PatternFly's link underline is removed from its items.
* Editable metadata: name, description, format.
* **Save** (Ctrl+S) and **Revert**. An unsaved-changes guard runs on navigation (`beforeunload` and
  router blocker).
* **Validate on instance…** (§7.8.5) validates against a connected instance without loading the
  profile.
* **Format** (pretty-print) for JSON.

#### 7.8.4 Editing before loading

The user can tweak a profile before loading it. **There is no templating engine**: no
placeholders and no variables. Instead, the Load dialog *optionally* lets the user edit the content
before it is sent (§7.8.5, step 2).

* The edit applies to a **temporary copy**. The stored profile is unchanged unless the user
  explicitly chooses "Save changes back to the profile".
* In bulk mode, the same (possibly edited) content is sent to all selected instances. To send
  different content to different machines, the user loads them separately, or keeps separate
  profiles.
* For machine-specific values, Jsonnet profiles can use Agama's own hardware helpers
  (`import 'hw.libsonnet'`), evaluated on each target (§7.8.5). This is an Agama feature the
  dashboard passes through unchanged, not dashboard templating.

#### 7.8.5 Loading a profile into instances

Entry points:

* **Load into…** on a profile (choose instances);
* **Load profile…** in the row menu of an instance (choose a profile);
* **drag & drop**: drag a profile row or card onto an instance row (or onto the selected rows).
  Drop targets are highlighted while dragging. Keyboard alternative: the menu actions above.
* **a file from the desktop**: one JSON or Jsonnet file dropped onto an instance row is handled
  like a dropped profile, but it is **not stored** in the library (upload it on the Profiles page
  to keep it). The format is detected as for an upload (§7.8.2), with the same 1 MiB limit; a
  profile bundle, an AutoYaST file or several files at once are refused with a toast ("Cannot
  load …", "Drop one file at a time"). The rows that can take it are highlighted while files are
  dragged over the page, and files dropped anywhere else on the Instances page are refused, so
  that the browser does not open them in place of the dashboard. In the Load dialog the file is
  the first choice, "<file name> (dropped file)", and "Save changes back to the profile" is not
  offered for it.

The menu actions, and a drop onto a selected row (for the whole selection), open the **Load
dialog**. A drop onto a row that is not selected opens a small menu at the drop point instead,
titled "Load <profile> into <instance>":

* **Merge** and **Replace** load the stored profile into that instance at once (step 4, with the
  mode of step 3). A toast reports the outcome: "Loaded … into …", or "Loading … into … failed"
  with the failed stage and the Problem Details.
* **Edit before loading…** opens the Load dialog with that profile and instance, at step 2 with
  **Edit before loading** on. Back leads to step 1 as usual.
* Escape or a click elsewhere closes the menu without loading. The first item has the focus, so
  the arrow keys and Enter work in it.

The Load dialog has these steps:

1. **Targets and profile** (pre-filled from the entry point).
2. **Review / edit (optional)**: the profile content is shown read-only, with an **Edit before
   loading** switch.
   * When the switch is on, the editor becomes editable on a *copy* of the content.
   * "Save changes back to the profile" is offered but off by default, and the original stays
     untouched.
   * The user may skip this step entirely and load the profile as stored.
   * The step fits the dialog without a scroll bar: the editor takes the height the switch, the
     problem list and the checkbox leave (at least 10rem). A long problem list scrolls on its own.
3. **Mode**: **Merge** (`PATCH /api/config {"update": …}`, default, same as `agama config load`) or
   **Replace** (`PUT /api/config`, removes everything not in the profile).
4. **Apply**: for each target in parallel (max 4), the dashboard:
   1. takes the content (the edited copy if edited, otherwise the stored profile);
   2. for **Jsonnet**, calls `POST /api/private/profile/evaluate {"profile": text}`. A `400` shows
      the Jsonnet error (`detail`) and stops for that target;
   3. checks that the result parses as JSON (client side);
   4. calls `POST /api/private/profile/validate {"profile": json}`. A `400` shows the `errors[]`
      list;
   5. sends `PATCH` or `PUT /api/config`.

   Per-target results (✔ / ✖ with Problem Details) are listed in the dialog.
5. After success, the instance moves to busy (proposal computation) and then usually to Ready or
   Not configured. The dialog offers "Install now" for targets that became `readyToInstall`; it
   opens the install confirmation (§7.7.1) for them.

Guard: loading is disabled for instances that are not connected, whose status is not known yet,
or whose stage is `installing`, `finished` or `failed`. Agama would reject or ignore it. The
reason is shown next to the instance in the dialog and as the tooltip of the disabled row action.
A drop onto such a row is not accepted. Unknown stages are allowed; the instance answers for
itself.

If the dialog is closed while loading runs, loading continues and a toast reports the outcome.

#### 7.8.6 Resetting the configuration

**Reset configuration…** in the row menu, below Load profile…, loads an empty profile with
Replace: `PUT /api/config {}`. Every setting is removed, including the selected product, so the
instance usually becomes Not configured.

* It has the same guard as loading (§7.8.5), with the reason as the tooltip of the disabled action.
* A confirmation comes first: "Reset the configuration of <instance>?", with what is lost and a
  hint to keep it with "Save as profile…" (Configuration tab of the details). **Reset** (danger)
  and **Cancel**.
* A toast reports the outcome: "The configuration of … was reset", or the error.

### 7.9 Automatic discovery (discovery server)

Browsers cannot browse mDNS (§2.6). The **Agama discovery server** does it for them: a small
Node.js program the operator starts on their own computer with `npx agama-discovery-server@latest`.
It browses `_agama._sub._https._tcp` on the local networks and offers the instances it finds over a
REST API and a WebSocket event stream at `http://localhost:9580`. It is a separate project, with
its own repository and specification (`agama-discovery-server`, its `SPECIFICATION.md`: "server
spec" below). The dashboard works without it: manual adding stays.

#### 7.9.1 Finding the server

* Settings (§7.10): `discovery` (default off) and `discoveryAddress` (default
  `http://localhost:9580`). Only `http://localhost:<port>` and `http://127.0.0.1:<port>` are
  accepted (the scheme may be left out, the port may not), because the CSP allows only these
  (§9.1). IPv6 literals cannot be written reliably in CSP sources.
* **Switched on by itself:** until the user switches discovery on or off, it starts off, and the
  dashboard reads `GET /api/v1/info` once at start, in the background (no `no-cors` request, no
  retries). If a discovery server (`service` `agama-discovery-server`) answers within 3 s,
  discovery is switched on for this page load; otherwise it stays off. This is not remembered: the
  next load looks again. Once the user switches it (the masthead switch or Settings),
  `discoveryChosen` is set and their choice is kept on the next loads, without the check. A choice
  made while the check runs wins. In another tab a stored state that is not the user's choice
  does not change the tab's own.
* While the dashboard is open and discovery is on, it reads `GET /api/v1/info` (server spec §5.3):
  at start, every 30 s while not connected, at once when the dashboard tab becomes visible again,
  on **Check again**, and when the settings change.
* `service` must be `agama-discovery-server` and `apiVersion` 1. Otherwise the dashboard shows
  "Another program answers at …" or "The discovery server … does not offer the API this dashboard
  uses. Update the discovery server." with the start command.
* A failed CORS request is followed by an opaque (`no-cors`) one, like the instance probe
  (§7.2.3). If that one succeeds, the server runs but does not allow this dashboard's origin (server
  spec §8.3): the dashboard shows the start command with `--allow-origin <origin>`. If it fails too,
  the server is not running.
* Then it opens `ws://<address>/api/v1/events` (server spec §6). The `hello` gives the full list;
  `instanceFound`, `instanceUpdated` and `instanceLost` change it; `scanStarted` and `scanFinished`
  drive the scan button; `mdnsState` drives the mDNS warning. Unknown event types and fields are
  ignored.
* Without a `hello` within 5 s, or without any message for 60 s (the server sends a keepalive
  every 25 s), the connection counts as dead. After a lost connection the dashboard looks for the
  server again after 1 s, doubling up to 30 s. The list is empty meanwhile.
* Nothing about discovered instances is stored: the list lives in memory and is the server's
  `hello` after every connection.

#### 7.9.2 Adding discovered instances

* **Automatic:** every `active` instance the server lists that is not registered yet is added to
  the instance list as soon as it appears: at the `hello`, on `instanceFound`, and when the
  instance list changes (e.g. in another tab). There is no separate list of discovered instances
  and no confirmation. A toast reports it: "Added agama-2, found by the discovery server", or
  "Added n instances found by the discovery server" for several at once. A `stale` instance (one
  that did not answer recently and may be switched off) is not added; it is added when it is
  `active` again.
* **Addresses** of a discovered instance: the server's `url`, and `https://<ip>` for each of its
  addresses that is not link-local, with the port of `url`. The server already drops the announced
  port when it is 443 or Agama's wrong 433 (A4, server spec §5.2), and keeps any other one (port
  forwarding, the mock instances). IPv4 comes before IPv6. With `preferIpAddress` (§7.2.4) the IPv4
  addresses come before the name, so the instance also works where the operator's OS does not
  resolve `.local` names; otherwise the name comes first. The instance is registered with all of
  them (source `discovery`, the first one active). The table then shows what it needs (certificate,
  login), and known passwords log in automatically (§7.3.2).
* **Name:** the instance's label is its mDNS host name without `.local` (the server's `hostname`,
  e.g. `agama-2`). Every Agama reports the host name `agama`, which would be the name of all of
  them (§6), while mDNS gives each one its own name in the network. The label is set once, when
  the instance is added; it does not follow later changes of the `.local` name, and can be renamed
  like any other (§7.1.5).
* **Registered** means that one of its IP addresses is a known address of a registered instance,
  or, for an instance whose IP addresses are not known yet (not logged in), its name. A `.local`
  name may have moved to another machine (§7.2.4), so a name never decides against the IP
  addresses. The comparison is by host and port, so it needs no Agama change. A manually added
  instance that the server finds is therefore not added twice.
* **Current names:** the `.local` names the server announces for the active entries that match a
  registered instance are that instance's current names, the only names the dashboard shows
  (§7.2.4). They follow the server's events: a renamed instance shows its new name, a name that
  is no longer announced disappears.
* **Removing:** a registered instance that matches an `active` entry of the server cannot be
  removed, whoever added it, because it would be added again at once (§7.1.5). It can be removed
  once the server no longer lists it as active (goodbye, stale, expired), or when discovery is
  switched off (the list is then empty). Instances that the server does not list can always be
  removed.
* **Masthead** (§8.1): an **mDNS discovery** switch turns discovery on and off (the `discovery`
  setting). Hovering or focusing it shows a popover with the state and a **Settings** link
  (`#/settings#discovery`); it stays while the pointer or the focus moves into it. It is rendered
  right after the switch, so the keyboard reaches its buttons and links. Its title and a short
  summary are the switch's accessible description. The popover says:
  * off: "Discovery is off", and what switching it on does;
  * connected: "Discovery server 1.0.0", and "n instances found in the network, added to the
    list." (or "No Agama instances found in the network yet."), or "Searching the network…" during
    a scan. The title is a link with an external-link icon that opens the server's status page
    (`<address>/`, server spec §5.6) in a new tab. No icon is shown next to the switch;
  * connecting: the address; a spinner is shown next to the switch;
  * a problem: the problem with the details, as a warning. There is one popover: a warning icon
    ("Discovery server problem") next to the switch marks the problem, and hovering, focusing or
    clicking it opens the same popover as the switch. When the server cannot use
    mDNS (`mdnsReady: false`), "The discovery server cannot search the network" with its
    `problem`, or else a hint about the firewall (multicast DNS, UDP port 5353). When the server
    refuses the origin or is incompatible, what to do, with the command.
* **Not running** (also a problem): "The discovery server is not running". The popover
  explains how to start the server, with the command and a copy button
  (`npx agama-discovery-server@latest`, plus `--port <n>` for another port; without `-y`, so npm asks the
  user to confirm the installation). It names the address it looks at and offers **Check again**.
  When the browser will ask for the local-network permission (§4.1), a note says to allow it. The
  dashboard's origin is not part of the command, because the server allows any origin during its
  development phase (server spec §8.3, §14).
* **Scan**, next to **Add** on the Instances page (§8.2), asks the server for a scan over the
  WebSocket (`{"type": "scan"}`, server spec §6.3). It shows a spinner and is disabled until
  `scanFinished`. Without a connection it is disabled, and its tooltip points to the icon at the
  top.
* **Switched off:** no icon, no Scan button, and no request goes to the server. Instances added
  earlier stay.

#### 7.9.3 Alternatives that are not used

* **A3** (§3): an Agama endpoint that browses Avahi. It needs an Agama change and an instance that
  is already added and connected. It could become a second source later.
* **Pre-scripts** (below): work with unmodified Agama but are intrusive.

#### 7.9.4 Alternative idea: discovery via pre-scripts (not implemented)

Recorded for reference; the discovery server (§7.9.1) made it unnecessary. It would work with
unmodified Agama, but it is intrusive.

* **Why not `avahi-browse`:** the live image ships only the `avahi` package, without
  `avahi-browse` (`avahi-utils`). The query would have to go to `avahi-daemon` over D-Bus with
  `busctl` (from systemd, available in the image), using `org.freedesktop.Avahi.Server`
  `ServiceBrowserNew` / `ServiceResolverNew` for `_agama._sub._https._tcp`.
* **How it would work:**
  1. **Browse.** `PATCH /api/config` with `{"update": {"scripts": {"pre": [{"name":
     "dashboard-discovery-<uuid>", "content": "<busctl-based script>"}]}}}`. Agama runs pre-scripts
     right after the config is set (only in stage `configuring`). The script writes its result as
     JSON to the web UI directory under a random, unguessable name, for example
     `/usr/share/agama/web_ui/.dashboard-<random>.json`.
  2. **Read.** The web server serves that directory without authentication, and with the CORS
     headers, so the dashboard reads it with
     `GET https://<instance>/.dashboard-<random>.json`.
  3. **Clean up.** A second pre-script (again with a new unique name, because a script name runs
     only once) deletes the file. The dashboard then removes both script entries from
     `scripts.pre`.
* **Known caveats to solve first:**
  * Every `PATCH /api/config` re-runs the whole configuration process. The instance turns busy and
    the proposal is recalculated, so this suits a manual "Discover now" action, never periodic
    refresh.
  * Script entries stay in the user's config. A PATCH cannot remove them, and a `PUT` of the
    previous config could overwrite concurrent changes made in the Agama UI.
  * Until it is deleted, the result file is readable without login by anyone who knows the
    random name.
  * The `busctl` signal handling in a shell script (start the browser, collect `ItemNew` signals
    for a few seconds, resolve each item) is fragile and must be tested on a real live image.

### 7.10 Settings page

The settings are:

* auto-login on/off;
* known passwords (§7.3.2);
* session persistence (`tab` / `browser`);
* prefer IP address;
* confirm bulk actions (`confirmBulkActions`). When it is off, the bulk finish actions (Reboot,
  Power off, Halt) skip their confirmation. Bulk load has no separate confirmation to skip: the
  Load dialog itself is the confirmation. **Install and
  Remove always ask for confirmation** (§7.7.1, §7.1.5), whatever this setting says;
* the discovery server (§7.9.1): on/off, and its address. An invalid address keeps the stored one
  and shows why. The card also shows the connection: "Connected to the discovery server 1.0.0. It
  has found n instances.", or the same hints as the masthead popover. Its **Settings** link opens
  the page at this card (`#/settings#discovery`);
* the CORS boot parameter helper (origin).

The page also offers **Export all data** (instances and profiles as JSON, **never login
passwords or tokens**; profiles are exported verbatim, including any passwords in their content,
§9.2.1) and **Reset dashboard** (clears all `agama-dashboard:*` storage after confirmation).

### 7.11 Terminal

A root shell on an instance, through Agama's own terminal endpoint (the one behind the terminal of
Agama's web UI), in a modal dialog of the dashboard. (A popup window was tried first and dropped as
too intrusive, and popup blockers get in its way.)

* **Entry point:** **Open terminal…** in the row menu, after Open UI. It is enabled while the
  instance is `connected` (logged in).
* **Endpoint** (`agama-server/src/terminal/web.rs`, §2.1): `wss://<activeAddress>/api/terminal/ws?token=<token>`,
  the active address and the session's token, like the event stream (§2.4). ✔ Verified against
  a real instance (2026-12-04, Node and Chromium).
  * Binary frames carry the keystrokes (UTF-8) and the shell's output.
  * Text frames carry JSON control messages. The client sends `{"type": "resize", "cols", "rows"}`
    when it opens and whenever the terminal's size changes (the pty starts at 24×80). The server
    sends `{"type": "exit", "code"}` when the shell ended on its own (`exit`, `exit n`, Ctrl-D), or
    `{"type": "killed", "signal"}`, right before it closes the socket.
  * Every connection starts a new shell; closing it ends the shell. There is no session to
    resume, so a dropped connection is **not reconnected silently**.
* **Dialog:** a large modal, titled `Terminal: <name> (<address>)` (the name alone when it is the
  address).
  * Under the title: the state ("Connecting…", "Connected", …, a `status` live region, also the
    dialog's description) and the hint "Ctrl+Shift+L leaves the terminal".
  * The body is the terminal: xterm.js with the fit add-on, black whatever the dashboard's theme,
    `min(70vh, 640px)` high. It follows its size (a `ResizeObserver`), and has the focus once
    it is connected.
  * The footer: **New session** (only after a session ended) and **Close**.
  * Closing the dialog (Close, the ✕ button, Escape outside the terminal) ends the shell. One
    terminal is open at a time; the dashboard behind it is inert, as for every dialog.
* **How a session ends:**
  * `exit`: the dialog closes, like a terminal window (and Agama's terminal panel).
  * `killed`: "[terminated by signal n]" in the terminal; the state "The shell was terminated by
    signal n."; New session.
  * The connection closes without a message: "[connection lost]"; "The connection was lost.";
    New session.
  * The connection does not open: "Cannot connect to the terminal."; New session. Then
    `GET /api/terminal/ws` tells an Agama without the terminal (`404`): "This Agama version has
    no terminal.", without New session.
  * New session without a current token: "Not logged in. Log in to the instance in the dashboard,
    then try again."
* **Keyboard (WCAG 2.1.2):** the terminal takes almost every key, Tab included. **Ctrl+Shift+L**
  moves the focus to New session or Close; xterm.js sends nothing to the shell for it. This is the
  same key as in Agama. **Escape** goes to the shell (vi, less) while the terminal has the focus,
  and closes the dialog elsewhere in it.
* **Fonts:** the terminal uses Red Hat Mono, bundled with PatternFly. It is loaded before the
  terminal opens, because xterm.js measures the cell size then, so the terminal does not depend on a
  monospace font of the operator's system.
* The dialog and xterm.js (`@xterm/xterm`, `@xterm/addon-fit`, its CSS) are loaded on first use,
  as a separate chunk (`React.lazy`).

---

## 8. User interface

### 8.1 Layout

PatternFly `Page` with a masthead ("Agama Dashboard", the dashboard origin, the **mDNS discovery**
switch with the discovery server's state (§7.9.2), and the Appearance settings) and a
vertical nav with **Instances**, **Profiles**, **Settings** and **About**, each with an icon
(server, code file, cog, info; decorative, the text is the link name). A hamburger button at the start of the masthead
(PatternFly `PageToggleButton`, accessible name "Main navigation", `aria-expanded`) hides and shows
the nav. PatternFly manages the state: open from its xl breakpoint (1200 px) on, closed and shown
over the page below it; not remembered across reloads.

The masthead also has the **Appearance** settings, as in the Agama web UI: an icon button (Material
Symbols "routine", with a tooltip) that opens a popover with two button groups:

* **Color scheme:** Automatic, Light, Dark (`pf-v6-theme-dark` on `<html>`);
* **Contrast:** Automatic, Standard, High (`pf-v6-theme-high-contrast`).

"Automatic" (the default for both) follows the browser and OS preference
(`prefers-color-scheme`, `prefers-contrast`), also when it changes. The choices are the
`colorScheme` and `contrast` settings (§6). They are applied before the first paint, set the CSS
`color-scheme` for native controls, and follow changes made in another tab. A popover rather than
a menu, so the groups are reachable with Tab; Escape closes it.

### 8.2 Instances page

```
┌ Instances ─────────────────────────────────────────────────────────────────────────────┐
│ [Add] [Scan] [Install] [⋮]                                           🔎 filter  │ 2 installing │
├──┬──────────────────────────┬────────────────────┬──────────────┬──────────┬─────┬──────┬───┤
│☐ │ Instance                 │ Status             │ Hardware                               │   │
├──┼──────────────────────────┼────────────────────┼────────────────────────────────────────┼───┤
│☐ │ agama-test 🖥             │ ● Ready to install │ Model    innotek GmbH 1.2              │ ⋮ │
│  │ agama.local · 192.168.1.113                   │ CPU      AMD Ryzen 9 7950X3D…          │   │
│  │                          │                    │ RAM      4 GiB                         │   │
│  │                          │                    │ Disks    1 × 32 GiB                    │   │
│  │                          │                    │ Network  1 × Ethernet                  │   │
│☐ │ lab-node-2 🖥             │ ▓▓▓▓▓░░ 63 % Installing software │ Model    …                │ ⋮ │
│☐ │ agama-3.local 🖥          │ ⚠ Certificate not trusted or offline  [Open to accept] [Retry] │
└──┴──────────────────────────┴────────────────────┴────────────────────────────────────────┴───┘
   Row actions (kebab): Open UI ▸ new tab | Open terminal… ▸ dialog | Log in / Log out |
                        Load profile… | Reset configuration… | Install | Reboot/Power off |
                        Refresh | Details | Rename | Remove
```

* The toolbar buttons and the items of the row menu have icons. An action has the same icon
  everywhere (Install…, Remove, and Reboot…, Power off…, Halt… in the row menu, the
  toolbar's bulk menu and the Installed menu of the Status column).
* Selecting a row opens the **details drawer** with these tabs: Overview (addresses, status, issues,
  questions), Hardware, and Configuration (read-only `GET /api/config` viewer and "Save as
  profile…"). The installation progress is shown only in the Status column (§7.7.2).
* **Save as profile…** opens the "Save configuration as profile" dialog: a **Name** (required,
  focused) and an optional **Description**. The suggested name, "<instance> configuration", is
  already free ("… (2)" when taken). A name used by another profile (case-insensitive, §6) is an
  error under the field and disables **Save**, so an existing profile is never overwritten. Save
  stores the configuration shown when the dialog was opened as a JSON profile and confirms it with
  a toast; Cancel stores nothing.
* Profile rows dragged from the side panel ("Profiles" quick list on the right of the Instances
  page, shown when profiles exist, hidden and shown with "Hide profiles" / "Show profiles") can be
  dropped onto instance rows (a row that is not selected offers Merge, Replace and Edit before
  loading in a menu, §7.8.5). When the table and the panel do not fit side by side, the panel
  moves below the table instead of making the page scroll sideways. Hovering an entry shows the
  profile's description in a tooltip on its left (hidden when the drag starts). Without a mouse,
  "Load profile…" in the row menu does the same, and "Load into…" on the Profiles page for several
  instances. The toolbar has no "Load profile…" button.
* **Filter:** the search field above the table matches the label, the host name and the addresses
  (case-insensitive substring). While filtering, "Displaying X of Y instances" is shown right of
  the field (a status, so screen readers announce it). "Select all" and the bulk actions apply to
  the selected rows that are shown; selected rows hidden by the filter are left out. No match shows
  "No instance matches “…”".
* **Empty state:** the CORS note with the copy button, **Add** and **Scan**.
* **Discovery** (§7.9.2): instances the discovery server finds are added to the table
  automatically. **Scan** (while discovery is on) searches the network at once; the server's state
  and details are in the masthead (§8.1).

### 8.3 Profiles page

A table as in §7.8.1, an upload drop zone, and the editor route `#/profiles/:id`.

### 8.4 Feedback and accessibility

* Async actions use PatternFly alerts (toast group) for results. Failures are shown with their
  Problem Details (`title` and `detail`; `errors[]` as a list).
* Accessibility target: WCAG 2.1 AA. All drag & drop operations have menu equivalents. Status is
  never conveyed by colour alone (icon plus text). Every control is keyboard reachable.
* Dialogs put the focus on their first field: the Add wizard on the address, its login step and
  the Login dialog on the password field (also after a failed attempt).
* Checked by an automated audit (axe, §13.2) and a keyboard-only E2E flow.
* Locale: send `Accept-Language` with the browser language, so Agama translates step and issue
  texts.

### 8.5 About page

`#/about`, last in the nav: what the dashboard is and how to use it, as static text in two
sections.

* **What it is:** monitoring and controlling several Agama installers at once; a static page
  without a backend, talking directly to the instances; instances, profiles and settings stored in
  the browser only, passwords never stored.
* **How to use it**, as numbered steps: boot the installers with `inst.cors` (the dashboard's own
  boot parameter, with the copy button of §7.1.2); add the instances, or run the discovery server
  (its command for the configured address, with a copy button, §7.9.1); log in (known passwords,
  with a link to Settings); prepare a profile (link to Profiles); load it and install. A closing
  sentence names the other row actions (Open UI, terminal, details, logs).
* **Footer:** "Built on `<date>` from commit `<short commit>`.", the date in English and 24-hour
  UTC, with the time zone ("December 4, 2026 at 18:14 UTC", the same for everyone), and the commit
  linking to its sources (`<repository>/tree/<commit>`, new tab), plus "The build
  includes uncommitted changes." for a build from a modified working tree. `vite.config.ts` sets
  them at build time (`__BUILD_INFO__`, read by `src/buildInfo.ts`): in GitHub Actions from
  `GITHUB_SHA`, `GITHUB_SERVER_URL` and `GITHUB_REPOSITORY`, otherwise from `git` (`HEAD`, the
  `origin` remote as an HTTPS URL, `git status`). Without git only the date is shown, and without a
  known repository the commit is not a link.

---

## 9. Security and privacy

### 9.1 Network boundaries

* The app issues requests **only** to registered instance addresses, to its own origin for static
  assets, and to the discovery server at its configured loopback address (§7.9.1). It loads no
  external fonts, CDNs (Monaco bundled), analytics or error reporting.
* `index.html` ships a CSP meta tag:
  ```
  default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: https:; font-src 'self'; worker-src 'self' blob:;
  connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:*
    ws://127.0.0.1:*; frame-src 'none'; object-src 'none'; base-uri 'self'
  ```
  (`https:` in `connect-src` is required because instance addresses are user-defined. The
  `localhost` and `127.0.0.1` sources are for the discovery server, which serves plain HTTP on the
  operator's computer; these are "potentially trustworthy" origins, so an HTTPS dashboard may use
  them. The port is a wildcard because the address is configurable.
  `frame-ancestors` cannot be delivered in a meta tag (Chromium logs a console error for it), and
  GitHub Pages cannot set headers, so clickjacking protection is left to self-hosters who serve
  the app with a `Content-Security-Policy: frame-ancestors 'none'` header.)
  `img-src https:` allows product icons from instances. It may be dropped if icons are not shown.
* A CI test (unit + e2e) asserts that no request goes to a host other than the app origin, the
  mock instances and the discovery server address.

### 9.2 Passwords

This section is about **login passwords**: the root password of the installer used for
`POST /api/auth`, and known passwords (§7.3.2). Passwords inside an installation configuration are
covered by §9.2.1.

* Login passwords exist only in:
  * the login form state, cleared right after submit;
  * the request body of `POST /api/auth`;
  * the in-memory `CredentialVault`.
* **Never** in logs, `console.*`, error messages, toast texts, exported data, URLs, React DevTools
  labels, test snapshots, localStorage, sessionStorage, IndexedDB, cookies, the Cache API or
  any other persistent storage.
* A `redact()` helper is applied to everything logged, and to request and response data shown in
  error messages, toasts and debug views. It removes `password`, `token`, `Authorization` and
  `secret` keys. ESLint forbids `console.log` outside a
  `logger` module that applies `redact`.
* **Decision: passwords are always memory-only and never stored anywhere**, not even encrypted
  and not optionally. They are lost on reload, and the user re-enters them (§7.3.2). The Zustand
  credentials store has no persistence middleware, and a unit test asserts that.
* **Exception, the reveal toggle:** password *input fields* (login dialog, adding a known password)
  may offer a show/hide toggle. Rules:
  * hidden by default;
  * user-initiated only;
  * affects only the value currently being typed in that field;
  * resets to hidden on submit, close or unmount;
  * never applies to saved passwords: there is no UI anywhere that displays a stored known
    password.
* Password inputs: `type="password"` (switching to `type="text"` only while revealed),
  `autocomplete="off"`, `spellcheck="false"` (prevents the text being sent to spell-check
  services when revealed), and no username field, so browsers are not prompted to offer saving. A browser password manager acting
  on its own is outside the app's control. The docs mention it.
* Unit test: render all components with a sentinel login password and assert it never appears in
  the DOM text, the storage contents or captured console output. The only allowed occurrence is the
  `value` of the focused input while revealed. A separate test checks that the toggle resets to
  hidden after submit or close, and that the known-passwords list never renders a secret.

#### 9.2.1 Passwords in installation configurations

Profiles and the instance configuration can contain passwords for the system being installed, for
example `root.password` and `user.password` (plain unless `hashedPassword: true`). `GET /api/config`
returns them as configured, and `GET /api/proposal` echoes the root password in plain text (§2.1).

* They are **configuration content, not credentials of the dashboard**. They may be displayed
  where configuration content is displayed and needed: the profile editor (§7.8.3), the review step
  of the Load dialog (§7.8.5), and a profile created "From instance" (§7.8.2).
* They are stored and exported with the profile, verbatim, because the profile is the user's
  content (§7.8.1). The docs recommend `hashedPassword: true` for profiles that are shared.
* They are never logged, and never shown in error messages or toasts: `redact()` still applies
  there.
* The dashboard reads only the `storage` part of the proposal (§7.7.1). It does not display the
  proposal's `users` part.

### 9.3 Tokens

* Tokens are bearer credentials equal to root access on the installer. They are stored in
  `sessionStorage` (setting `tab`, the default) or `localStorage` (setting `browser`), each with its
  `exp`. Expired tokens are deleted on start.
* Tokens are never displayed or exported. They appear in a URL only in two places:
  * the deliberate `/login?token=` handoff (§7.6);
  * the WebSocket URLs `wss://<host>/api/ws?token=` (§2.4) and
    `wss://<host>/api/terminal/ws?token=` (§7.11). These URLs are never shown, logged
    (`redact()` strips the `token` query parameter from URLs) or put in error messages. Agama
    does not write them to its request logs (A2).

### 9.4 Other

* Profile content is user data. It is stored locally and sent only to instances the user chooses.
* The CORS guidance prefers the exact origin over `*`.
* Profile rendering in the UI uses the code editor and text nodes only. Never use
  `dangerouslySetInnerHTML` with instance-provided strings (issue descriptions, step texts).

---

## 10. Error handling catalogue

| State or error | Message (short) | Primary action |
|---|---|---|
| `localNetworkDenied` | The browser blocks this site from accessing devices on your local network. | Explain how to allow "Local network access" for the dashboard origin in the site settings, then Retry |
| `unreachableOrUntrusted` | Cannot connect: certificate not trusted, host offline, or name not resolvable. | Open to accept certificate · Retry · Edit address |
| `corsNotEnabled` | Instance reachable but does not allow access from this dashboard. Either it was booted without `inst.cors=<origin>` (or with a different origin), or the Agama version is too old to support `inst.cors` (it requires a build newer than Agama 25). | Show the boot parameter `inst.cors=<origin>` (copy) |
| `notAgama` | The address does not respond like an Agama installer. | Edit address |
| `needsLogin` | Login required. | Log in |
| `loginFailed` | None of the known passwords worked. | Log in |
| `agamaTooOld` | This Agama version is too old for the dashboard. It needs a build with browser WebSocket login and the CORS header fix (A1, A2). | Boot the instance with a newer Agama image, then Retry |
| `reconnecting` | Live updates interrupted, reconnecting… The last known status stays visible, greyed out. | None needed (automatic). Retry now |
| `stopped` | Rebooted / Powered off / Halted: the installer is no longer running (§7.7.2). Grey, not an error. | Remove · Retry |
| `400` from config/validate | Show `title`, `detail` and `errors[]`. | Edit profile |
| `400` from evaluate | Show the Jsonnet error text (monospace). | Edit profile |
| `5xx` | Show `title` and `detail`. | Retry |
| Timeout | "No response from instance within N s". | Retry |
| Storage quota | "Browser storage is full". | Export and delete profiles |

---

## 11. Non-functional requirements

* **Scale:** smooth with 50 instances (table virtualisation is not required up to 100 rows). Each
  connected instance holds one open WebSocket. An idle instance causes only the liveness check
  (`GET /api/ping` every 60 s, §7.7.3). Data is refetched only on events, and status events cause
  no refetch at all. 100 sockets are well
  within browser limits (Firefox: 200 by default).
* **Update latency:** a status change on an instance is visible in the dashboard within 1 s. The
  status comes straight from the event payload; issues, questions and the proposal come from a
  coalesced refetch (§7.7.3).
* **Performance:** initial load ≤ 2 s on LAN. Monaco is loaded lazily, only on the editor route
  and in the Load dialog.
* **Resilience:** state survives reloads (instances, profiles, settings, and optionally sessions).
  Instances that are offline at start show their cached `lastKnown` data.
* **Bundle:** no runtime dependency on network resources. `npm run build` output works offline.
* **Code quality:** `tsc --noEmit`, ESLint and Prettier are clean in CI. Coverage of `src/model`,
  `src/api` and `src/store` is ≥ 85 % lines.
* **Licence:** the repository's LICENSE file (GPL-2.0, as in Agama). Third-party dependencies must
  be compatible.

---

## 12. Project setup

* Toolchain:
  * Node.js 24 (LTS), pinned with `.nvmrc` and `"engines": { "node": ">=24 <25" }`;
  * npm with a committed `package-lock.json` (`npm ci` in CI).
* `package.json` scripts:
  * `dev` (Vite dev server, default `http://localhost:5173`);
  * `build`, `preview`, `test` (Vitest), `test:e2e` (Playwright);
  * `lint`, `typecheck`, `mock-agama` (start the mock server, §13.3).
* README sections:
  * Quick start;
  * Hosting options and the origin to use in `inst.cors`;
  * Certificate handling;
  * Minimum Agama version (a build with A1 and A2) and known limitations (A3–A5);
  * Local network access permission prompt (§4.1);
  * Running tests.
* CI (GitHub Actions): typecheck, lint, unit tests, build, e2e (Chromium + Firefox) against the
  mock server.
* Deployment (GitHub Actions): on push to `main`, after CI passes, build and publish `dist/` to
  GitHub Pages (`actions/upload-pages-artifact` + `actions/deploy-pages`). A smoke test loads the
  built app from a sub-path (`/agama-dashboard/`) to guard the relative `base`.

---

## 13. Testing

### 13.1 Unit tests (Vitest + RTL + MSW)

Pure logic (required, table-driven):

* `suggestNextUrl` (empty list; `agama.local` used; gaps such as 1, 3 used → `agama-2`; match via
  hostname).
* URL normalisation (IPv6 brackets, ports, `http`→`https`, trailing paths, invalid input).
* IP candidate ordering (§7.2.4) and link-local filtering.
* `toHardwareSummary` with both recorded live `/api/system` fixtures, from before product
  selection (no `storage`: no disks, the info icon) and after it, plus edge cases (missing fields, no drives,
  several NICs, wireless).
* `applyStatusEvent`: replaying the recorded installation (`install.events.json`) from an empty
  status reproduces every snapshot of `install.status.json`, with tasks compared by `id`. Applying
  buffered events on top of a snapshot that already includes them gives the same result
  (idempotence). `TaskStarted` and non-status events leave the status unchanged.
* Status derivation: every row of the §7.4 table, the progress percentage, and unknown stage
  tolerance. Answered and auto-answered questions do not count as pending.
* Storage summary: delete, resize and subvolume actions; SID lookup through partitions,
  filesystems and LVM; unknown SIDs; no proposal.
* Socket lifecycle: closed at token expiry (→ `needsLogin`), on logout and on remove; reopened on
  an active-address change before the old one closes; never two sockets per instance.
* `stopped`: set only after a finish action, excluded from the periodic re-probe, cleared by Retry.
* Connection diagnosis state machine with mocked `fetch` and `WebSocket` outcomes, including
  `agamaTooOld` (REST works, WebSocket rejected) and the single retry of step 5.
* Event stream: event → query mapping (every row of §7.7.3, unknown types ignored); status events
  cause no request; coalescing (a burst of events causes one refetch per query); reconnect back-off sequence; initial sync after
  every (re)open; liveness failure closes the socket; no `refetchInterval` in any query.
* `AgamaClient` sends no headers outside `Authorization`, `Content-Type` and `Accept-Language`
  (§5.4). `redact()` strips `token` from URLs.
* Profile store: CRUD, unique names, import bundle conflicts, persistence migration and quota
  errors.
* JWT `exp` decoding and the token refresh scheduling.
* `redact()`, plus the password non-disclosure test (§9.2, `src/test/privacy.test.tsx`): sentinel
  passwords through the Add wizard (wrong, then right, revealed), the Login dialog and Settings → Known
  passwords; none appears in the DOM, input values, Web Storage, console output or the "Export all
  data" file, and no session token is shown or exported, even when stored in `localStorage`.

Component tests: the Add wizard flow, the Login dialog, the Install confirmation (gating and the
storage summary), the Load dialog (Jsonnet error path, validation errors, merge vs replace, editing a copy leaves the stored profile unchanged unless "Save changes back" is chosen), and
the drag & drop fallback via menu.

### 13.2 E2E tests (Playwright)

Run against the mock Agama (§13.3), for Chromium and Firefox. Contexts use
`ignoreHTTPSErrors: true`, plus one test that does **not** ignore them, to exercise the
"untrusted certificate" path.

1. Empty state shows the CORS note with the correct origin. Copy works.
2. Add `https://agama.local` (resolved to the loopback address in both browsers, so no real
   instance on the network is reached): the suggestion is `agama.local`, and the next
   suggestion is `agama-2.local`.
3. Untrusted certificate → the state message and the "Open to accept" button.
4. CORS disabled on the mock → `corsNotEnabled` message.
5. Login with a wrong password, then the correct one. The password never appears in the DOM or
   in any storage (localStorage, sessionStorage, IndexedDB, cookies). After a page reload, the known
   passwords are gone and the "Enter passwords" banner appears.
6. Auto-login with a known password across three mock instances.
7. Hardware columns and the drawer show the fixture values.
8. After login via the mDNS name, the active address switches to the IP from the fixture, and the
   `.local` name is not shown without the discovery server (§7.9.2).
9. Profile: create, edit, rename, upload a file, delete, export or import a bundle, and data
   persists after reload.
10. Load a profile (JSON, merge), edited in the Load dialog. The mock receives the edited PATCH
    body. A Jsonnet profile dropped onto the row and merged from the drop menu shows the
    evaluation error in a toast. "Edit before loading…" from the drop menu opens the Load dialog
    at the review step.
11. Status transitions driven by the mock **through WebSocket events only**: product not
    selected → busy → not configured → ready → install (confirmation) → progress updates → finished → reboot. The test also asserts
    that no `status`, `issues` or `questions` request is made without a preceding event, reconnect
    or login (no polling).
12. Open UI in a new tab uses `/login?token=…`.
13. Discovery (§7.9) with the mock discovery server: its instances are added automatically with the
    IP address active, also one found while the page is open; logging in keeps one row per
    instance; listed instances cannot be removed (row menu and bulk) until the server loses them or
    discovery is switched off with the masthead switch; Scan; the switch's status popover and the
    server's status page opened from it; and the "not running" warning popover with the start
    command, also for another port set in Settings.
14. No request leaves the allowed hosts (request interception assertion). Over a tour of every page
    and dialog (Add wizard with login, drawer tabs, Load dialog with the editor, Install dialog,
    terminal dialog, profile list and editor, About, Settings), every HTTP request, WebSocket and worker
    URL goes to the
    dashboard origin, the mock instances (`localhost` and `127.0.0.1` on ports 9443–9449), the
    `agama*.local` names, or the discovery server (`http://localhost:9580`, where nothing listens,
    and the mock's `http://localhost:9589`, HTTP and WebSocket); `blob:` and `data:` URLs never
    leave the browser. The tour shows the Instances page without the discovery server, and at its
    end, with it, the Settings card and the Instances page with an added instance.
15. Mock in legacy mode (no A1, no A2): after login the instance shows `agamaTooOld` with its
    message, and no polling starts.
16. The mock drops the WebSocket (and, separately, stops answering without closing it): the row
    shows `reconnecting` with greyed data, then reconnects. Status changes made while the socket
    was down are visible after the resync.
17. Terminal (§7.11) with the mock's fake shell: Open terminal… opens the dialog with the title,
    the state "Connected" and the shell's greeting, with the focus in the terminal; typed keys reach
    the shell, and `stty size` shows the size of the dialog, not 24×80; Escape in the terminal
    keeps the dialog open; a killed shell keeps the dialog with New session, which connects again;
    Ctrl+Shift+L moves the focus to Close, where Escape closes the dialog; `exit` closes the
    dialog. A dropped connection shows "[connection lost]" and New session, and Close closes the
    dialog.

Accessibility (§8.4, [tests/e2e/hardening.spec.ts](tests/e2e/hardening.spec.ts)): the same tour
runs axe (`@axe-core/playwright`, tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) on each screen
and fails on any serious or critical violation. Monaco's internals are excluded. This test runs in
Chromium only: the rules check the DOM, which is the same in both browsers, and Firefox's content
process crashes when axe runs next to Monaco. A keyboard-only test adds and logs in to an
instance, opens the details drawer and opens "Load profile…" from the row menu with Tab, Enter,
the arrow keys and Escape only.

### 13.3 Mock Agama server (`tests/mock-agama/`)

A small Node (TypeScript) HTTPS server:

* a self-signed certificate is generated at start;
* configurable port, CORS origin (or none) and password;
* `advertiseIp`: the IPv4 address reported for the NICs in `/api/system` instead of the recorded
  one (global IPv6 addresses are dropped). The e2e mocks report `127.0.0.1`, so the IP switch of
  §7.2.4 reaches the mock and never a real host on the network;
* a scripted scenario (stage, progress and issue timelines) driven by a JSON file;
* `timeScale`: real time per recorded time (the e2e mocks use 0.001). `POST /__control/reset`
  accepts `{"preset", "timeScale"}`, so one test can slow a replay down (E2E 11 replays the
  installation at 0.02, about 11 s); the next reset restores the configured value. A replay ends in
  its target state, including the configuration;
* A1 and A2 behaviour by default, as in the real Agama: the explicit `Allow-Headers` list, and
  `/api/ws?token=` with `401` for bad tokens. A `legacy` flag switches both off (`Allow-Headers: *`,
  `/api/ws` accepts only the Bearer header) to test `agamaTooOld`;
* the terminal endpoint `/api/terminal/ws` (§7.11) with a fake shell
  (`tests/mock-agama/terminal.ts`), not a real one: it echoes the typed line and knows
  `stty size` (the size of the last resize), `echo`, `exit [n]` and Ctrl-D, `kill` (ends with
  `killed`, signal 9) and `drop` (closes the connection without a message). In `legacy` mode the
  endpoint does not exist (`404`).

It implements the endpoints of §2.1 with fixtures recorded from the live instance. It also exposes
`/__control` (localhost only) so tests can push state changes. Every state change emits the matching
WebSocket events, in realistic bursts. Tests can also drop sockets or stop responding. Several instances are run on
different ports, or with different `Host` headers mapped via Playwright's `--host-resolver-rules`
(Chromium) and a hosts entry (CI).

### 13.3.1 Mock discovery server (`tests/mock-discovery/`)

A small Node HTTP server with the REST API and the event stream of the discovery server (server
spec §5, §6), filled like its `--fake` option (server spec §9.3), so the tests need no multicast:

* listens on `127.0.0.1` and `::1`; the e2e tests use port 9589, not the default 9580, so a real
  server the developer runs does not interfere, and the default address shows the "not running"
  hint;
* `--fake <file>` with the initial instances (`tests/e2e/discovery-instances.json`: the mock
  instances on ports 9447 and 9448, announced as `agama-2.local` and `agama-3.local` with the
  loopback address), `--scan-ms` for the scan duration, `--allow-origin`;
* `POST /__control/instances` replaces the list and sends `instanceFound`, `instanceUpdated` and
  `instanceLost`; an observation may carry `"state": "stale"`. `POST /__control/mdns` changes the
  mDNS state; `POST /__control/reset` restores the initial state;
* the CORS, `Host` and WebSocket origin checks of server spec §8.2–§8.3.

`npm run mock-discovery -- --fake tests/e2e/discovery-instances.json` runs it for manual checks.

### 13.4 Manual and real-instance checks

* An optional e2e project `real` runs read-only tests (probe, login, status, hardware) against
  `AGAMA_E2E_URL` / `AGAMA_E2E_PASSWORD`, taken from environment variables and never committed.
* **A1 and A2 verification: done, passed** (2026-12-03, Chromium 157 and Firefox 153.7.0esr,
  headless, test page served from `http://localhost:8000`, against an Agama build with both
  changes, booted with `inst.cors=*` for the localhost test page):
  * the preflight answers `Access-Control-Allow-Headers: authorization,content-type,accept-language`;
  * login, Bearer `GET`s, and a `POST` with all three headers succeed;
  * an unlisted header (`X-Foo`) is blocked;
  * cookie credentials (`credentials: "include"`) still fail, as expected (§2.2);
  * `wss://…/api/ws?token=` opens, and events arrive after a config change;
  * a missing, malformed or tampered token is rejected;
  * `?token=` on REST returns `401`;
  * a token in `Sec-WebSocket-Protocol` is not accepted;
  * an idle socket receives no frames for 90 s (no server pings, §7.7.3).

  The token in the WebSocket URL is not written to Agama's request logs (A2).

  The mock Agama's default mode must reproduce these headers and this behaviour, so the e2e suite
  keeps guarding them in both browsers. Safari can be checked manually if it is ever needed.
* **Exact-origin setup:** the `real` e2e project runs against an instance booted with
  `inst.cors=<dashboard origin>`, the supported production configuration, not `*`. This also
  checks that the A1 header list works together with a specific `Access-Control-Allow-Origin`.
* (Earlier, 2026-12-02: before A1, Firefox 153.7.0esr already accepted `Authorization` with
  `Allow-Headers: *`.)
* **Self-signed certificate accepted by the user: done, passed** (2026-12-03, Chromium 157 and
  Firefox 153.7.0esr, headless, **without** any certificate-ignoring flag or capability):
  1. control run from `http://localhost:8000`: every request fails;
  2. `https://<instance>/api/ping` was opened and the warning page clicked through ("Proceed" in
     Chromium, "Advanced → Accept the Risk and Continue" in Firefox);
  3. the same test page then passed all REST and WebSocket checks listed above.

  Firefox 153 builds its error page from web components (`net-error-card`,
  `moz-button#advanced-button`, `moz-button#exception-button`). Older automation selectors
  (`#advancedButton`, `#exceptionDialogButton`) no longer match.
* Manual test of the dashboard's own certificate flow UI (§7.2.2: the "Open to accept" button and
  automatic advance) in Chrome and Firefox, for both the mDNS name and the IP address. (The browser
  behaviour it relies on is verified above, for an IP address.)

---

## 14. Feature index

Where each user-facing feature and constraint is specified.

| Feature or constraint | Sections |
|---|---|
| Show list of connected Agama instances | §7.1, §8.2 |
| Add instance by URL, suggest `agama.local` / `agama-2.local` … | §7.1.1, §7.1.3 |
| Note about `inst.cors=<origin>` when adding | §7.1.2 |
| mDNS name → read config, prefer IP; show only the `.local` names discovered now | §2.6, §7.2.4, §7.9.2 |
| Instances need `inst.cors` | §2.3, §7.1.2, §7.2.3 |
| Log in, show status (not configured, error, ready, installing, installed …) | §7.3, §7.4 |
| Basic hardware (model, CPU, RAM, disks + sizes, NIC count) | §2.1, §7.5 |
| Handle self-signed certificates | §2.5, §7.2.2 |
| Display the Agama web UI (iframe or tab): new tab only | §2.7, §7.6 |
| Open a terminal on an instance (dialog) | §2.1, §7.11, §8.2 |
| Start installation, show progress | §7.7 |
| Upload or create profiles | §7.8.2 |
| Edit profiles | §7.8.3 |
| Store locally in browser | §6, §7.8.1 |
| User-configurable profile name | §6, §7.8.2 |
| Delete profile | §7.8.1 |
| Load profile into instance (manual or drag & drop) | §7.8.5 |
| Reset the configuration of an instance (empty profile, with confirmation) | §7.8.6 |
| Tweak profile before loading (optional edit, no templating) | §7.8.4, §7.8.5 |
| Passwords never logged or displayed | §9.2 |
| No data sent outside dashboard and instances | §9.1 |
| Automatic discovery (discovery server on the operator's computer) | §2.6, §7.9, §7.10, §8.2, §9.1 |
| Try known passwords automatically | §7.3.2 |
| TypeScript + PatternFly | §5.2 |
| Unit and e2e tests | §13 |
| Minimum Agama (A1 and A2), live updates over WebSocket only | §2.3, §2.4, §3, §7.2.3, §7.7.3 |

---

## 15. Milestones

| M | Content | Exit criteria | Status |
|---|---|---|---|
| M0 | Project scaffold, CI, mock Agama server with A1/A2 behaviour and legacy mode. (A1 and A2 are done, §3.) | CI green | ✔ Done (2026-12-03) |
| M1 | Instance registry, Add wizard, URL suggestion, CORS note, probe and diagnosis, certificate flow | E2E 1–4 | ✔ Done (2026-12-03). The wizard's login step (§7.1.1, step 3) comes with M2. |
| M2 | Login, known passwords (memory), minimum-version check (`agamaTooOld`), event stream (WebSocket, coalescing, reconnect, liveness), status derivation, hardware, address resolution, Open UI | E2E 5–8, 12, 15, 16 | ✔ Done (2026-12-03). Instance deduplication (§7.1.4) is not part of M2. |
| M3 | Profiles library, editor (bundled Monaco and schema), import/export | E2E 9 | ✔ Done (2026-12-03). "Load into…" (§7.8.5) comes with M4; the card view is not implemented. |
| M4 | Load dialog (optional edit, Jsonnet, validate, merge/replace), drag & drop | E2E 10 | ✔ Done (2026-12-03). "Install now" after loading (§7.8.5, step 5) comes with M5. |
| M5 | Installation start, progress, finish actions, bulk actions | E2E 11 | ✔ Done (2026-12-03). Also brings "Install now" in the Load dialog (§7.8.5). |
| M6 | Hardening: a11y audit, privacy tests, docs | E2E 14. Checklist in §9 passed. | ✔ Done (2026-12-03). Also brings the instance filter and the Configuration tab (§8.2). |
| M7 | Discovery through the discovery server (§7.9): client, automatic adding, removal guard, masthead switch with its status popover and warning, Scan, settings, CSP, mock discovery server | E2E 13, 14 | Implemented (2026-12-04), waiting for CI. |
| M8 | Terminal (§7.11): Open terminal… in the row menu, the terminal dialog with xterm.js, the mock's fake shell | E2E 17 | Implemented (2026-12-04), waiting for CI. |

Possible follow-ups (later iterations): A3 as a second discovery source (§7.9.3); answering
questions in the dashboard; per-instance log download in bulk; grouping or tagging instances.

---

## 16. Decisions

These were open questions in draft 1, resolved on 2026-12-02:

| # | Topic | Decision | Applied in |
|---|---|---|---|
| 1 | Hosting | GitHub Pages. Users set `inst.cors=` to the real dashboard origin (`https://<owner>.github.io`). `inst.cors=*` is for testing only. | §1.4, §4.1, §7.1.2 |
| 2 | Password persistence | Always memory-only, never stored anywhere (no optional encrypted vault). | §6, §7.3, §9.2 |
| 3 | Upstream Agama changes | Approved where needed (A1–A5). Update of 2026-12-03: A1 and A2 are done. A3–A5 are out of scope for the first iteration (A4 is fixed separately). | §3, §15 |
| 4 | Profile load mode | Merge (`PATCH /api/config`) is the default. Replace stays available as an explicit option. | §7.8.5 |
| 5 | Agama UI embedding | New tab only, no iframe. | §2.7, §7.6 |
| 6 | AutoYaST | Not supported. Users convert manually (`agama config generate`). | §7.8.2 |

Resolved on 2026-12-03, after A1 and A2 were done and verified (§13.4):

| # | Topic | Decision | Applied in |
|---|---|---|---|
| 7 | Minimum Agama | Only builds that include A1 and A2 are supported. Older ones are detected by behaviour and shown as `agamaTooOld`. There is no reduced mode. | §1.2, §1.3, §3, §7.2.3, §7.4.1 |
| 8 | Update mechanism | WebSocket only. Status polling and the polling fallback are removed, along with the poll interval settings. A 60 s `GET /api/ping` liveness check remains, because Agama sends no WebSocket pings. | §2.4, §6, §7.7.3, §7.10, §11 |
| 9 | Automatic discovery | Out of the first iteration, together with the A3 Agama change. Instances are added manually. Superseded by decision 12. | §1.3, §3, §7.9, §14, §15 |
| 10 | Passwords in configurations | Passwords of the system being installed (in profiles, `GET /api/config`, the proposal) are configuration content. They may be displayed where needed, such as in the profile editor, and are stored and exported with the profile. Login passwords stay never displayed and never stored. | §1.2, §9.2, §9.2.1 |
| 11 | Status updates | The status is maintained from event payloads, without refetching. Recorded data showed that the events reproduce `GET /api/status` exactly. Other data is still refetched on events. | §2.4, §7.7.3, §11 |

Resolved on 2026-12-04:

| # | Topic | Decision | Applied in |
|---|---|---|---|
| 12 | Discovery | A separate discovery server (`npx agama-discovery-server`, its own repository) browses mDNS on the operator's computer; the dashboard reads it over `http://localhost`. No Agama change (A3) is needed, and discovery works before any instance is added. Discovery is on by default; the hint how to start the server is shown when it is not running. Found instances are added automatically, and cannot be removed while the server lists them (§7.9.2). | §1.3, §2.6, §3, §7.9, §7.10, §8.2, §9.1, §13 |
