# Agama Dashboard

<img width="1280" height="800" alt="agama-dashboard" src="https://github.com/user-attachments/assets/1c52a60b-fedd-4cf4-adfc-1df854b6ed20" />

A browser dashboard for monitoring and controlling several
[Agama](https://github.com/agama-project/agama) installer instances at once. It is a static web
app: no backend, no account. It talks directly from your browser to each Agama instance's HTTP
API and its WebSocket event stream. Instance addresses and settings are stored in the browser's
`localStorage`.

The full design is in [SPECIFICATION.md](SPECIFICATION.md).

[agama-dashboard.webm](https://github.com/user-attachments/assets/beafc17c-874d-4cce-8a76-219ef050ac54)

## Quick start

Use the hosted version at **<https://lslezak.github.io/agama-dashboard/>**, or run it locally
(Node.js 24, see [.nvmrc](.nvmrc)):

```sh
npm ci
npm run dev        # development server at http://localhost:5173
```

Boot each Agama instance with the dashboard's origin in `inst.cors` (see below), then add it in
the dashboard by address and log in with its root password.

To try the dashboard without a real installer, start a mock Agama instance in a second terminal:

```sh
npm run mock-agama -- --cors http://localhost:5173
```

and add `https://localhost:9443` with the password `agama`. You will have to accept its
self-signed certificate first (see [Certificates](#certificates)).

## Using the dashboard

### Instances

**Add** asks for the address (`agama.local` is suggested, then `agama-2.local`, …),
diagnoses the connection and guides you through the certificate and `inst.cors` problems, then
asks for the root password of the installer. After login, the row shows the status, the product,
the hardware and the addresses of the instance; the dashboard switches to its IP address. A
`.local` name is shown only while the [discovery server](#finding-instances-automatically)
announces it, because the name can change while the instance runs. The details drawer (click the
name) has the Overview, Hardware and Configuration tabs. The Configuration tab shows
the instance's current configuration, read-only, and can save it as a profile: **Save as
profile…** asks for a name, which must not be used by another profile, and a description.

When the [discovery server](#finding-instances-automatically) runs, the Agama instances it finds
in your network are added to the list automatically. They cannot be removed while the server
lists them, because they would be added again; switch **mDNS discovery** off at the top to remove
them. Instances it does not list can always be removed.

**Open terminal…** in the row menu opens a root shell on a logged-in instance in a dialog,
through Agama's own terminal endpoint. Each time it is a new shell; `exit` closes the dialog, and
closing the dialog ends the shell. The terminal takes almost every key, Tab and Escape included:
**Ctrl+Shift+L** moves the focus to the dialog's buttons.

Select rows with the checkboxes to act on several instances at once: **Install…**, **Remove** and, under **More actions**, the finish actions. There is no bulk login:
a password you enter for one instance is added to the known passwords (unless you uncheck that)
and logs in the other instances that use it automatically. The filter
above the table matches the name, the host name and the addresses; bulk actions apply only to the
selected rows that are shown.

### Finding instances automatically

Browsers cannot search the network for Agama instances (mDNS) by themselves. The Agama discovery
server does it for them: a small program you run on your own computer, next to the browser. It
needs [Node.js](https://nodejs.org/):

```sh
npx agama-discovery-server@latest
```

npm asks before it installs the package (also when a newer version is released): answer `y`.
Discovery starts off: when the dashboard loads, it checks once whether the server answers at
`http://localhost:9580`, and switches discovery on if it does within 3 seconds. Once you switch
it on or off yourself, the dashboard keeps your choice. While discovery is on, the
dashboard looks for the server while it is open, every 30 seconds and when you
come back to its tab, and adds the instances it finds to the list, named after their mDNS names
(`agama-2`, `agama-3`, …). **Scan**, next to **Add**,
searches again at once. The **mDNS discovery** switch at the top turns discovery on and off; point at it
to see the server's state. When the server is not available, a warning icon appears next to it,
and the same popover shows how to start the server. If you start the server on another port (`--port`),
change the address in **Settings → Discovery server**. Without the server, the
dashboard works as before: add instances by address.

#### Allowing mDNS in the firewall

The discovery server receives the instances' answers on UDP port 5353 (multicast DNS). If your
computer's firewall blocks it, the server runs but finds nothing, and the popover of the
**mDNS discovery** switch says to check the firewall. With firewalld (the default on openSUSE,
SUSE Linux Enterprise and Fedora), allow its predefined `mdns` service:

```sh
# Open the port now, until the next reboot or firewalld reload
sudo firewall-cmd --add-service=mdns
# Keep it open permanently
sudo firewall-cmd --permanent --add-service=mdns
```

Both commands change the default zone. If the network interface that reaches the instances is in
another zone (`firewall-cmd --get-active-zones` lists them), add `--zone=<zone>` to both commands.
`firewall-cmd --list-services` (with the same `--zone`) shows whether `mdns` is allowed.

### Profiles

The **Profiles** page is a library of Agama auto-installation profiles in JSON or Jsonnet, stored
in your browser. Create one from scratch, from a bundled example or from an instance's
configuration, or upload files (drop them on the page). The editor checks JSON against the Agama
profile schema as you type, and **Validate on instance** evaluates Jsonnet and validates the
result on a connected instance. **Export all** and **Import bundle** move the whole library
between browsers.

### Loading a profile

Drag a profile from the **Profiles** list next to the instance table onto an instance row. A small
menu opens there: **Merge** or **Replace** loads the profile at once (a notification reports the
result), **Edit before loading…** opens the Load dialog at its editing step. Dropped onto one of
the selected rows, the profile goes to all of them through the Load dialog. A JSON or Jsonnet
file dragged from your desktop onto a row works the same way; it is loaded but not added to the
profile library (upload it on the Profiles page to keep it). You can also use
**Load into…** on the Profiles page (for several instances), or **Load profile…** in a row's menu. The
Load dialog shows the profile, lets you edit a temporary copy before loading, and asks whether to
**merge** it into the current configuration (the default) or **replace** the configuration.
Loading is refused while an installation is running or after it has finished.

**Reset configuration…** in a row's menu loads an empty profile, which removes every setting
(including the selected product), after a confirmation.

### Installing

**Install…** is possible when an instance is ready to install (connected, no issues, no open
questions). The confirmation shows the product and what happens to the disks: which devices may
lose data, and which partitions are deleted or shrunk. With several instances you confirm by
typing their number. Instances that are not ready are listed as skipped.

While installing, the row shows the current step and a progress bar. A summary above the table
counts the instances that are installing, installed and failed. Everything is updated from the
instances' event streams; the dashboard does not poll.

When the installation has finished, **Reboot…**, **Power off…** and **Halt…** are offered. The
row then shows "Rebooted (installer no longer running)" (or "Powered off", "Halted"), which is not
an error. If an installation fails, **Download logs** saves the instance's logs as
`agama-logs-<host>.tar.gz`.

### About

The **About** page in the navigation describes the dashboard and the steps to use it, with the
`inst.cors` boot parameter and the discovery server command ready to copy. Its footer shows when
the dashboard was built and from which commit, with a link to the sources of that commit.

### Settings

- **Login:** log in automatically with the known passwords (the passwords you entered in this
  session), and whether sessions are kept in this tab only (the default) or in this browser.
- **Known passwords:** add, rename, reorder and delete them. They are never shown.
- **Discovery server:** whether the dashboard looks for it, and its address (`localhost` or
  `127.0.0.1` with a port).
- **Confirm actions on several instances:** off sends Reboot, Power off and Halt to several
  instances without asking first. Starting an installation and removing instances always ask.
- **Appearance:** the icon at the right of the top bar sets the color scheme (light or dark) and
  the contrast (standard or high). Both follow the browser and operating system by default
  ("Automatic").
- **Export all data** saves the instances, settings and profiles as JSON. **Reset dashboard**
  deletes everything the dashboard stored in this browser.

## Privacy and security

The dashboard has no backend. It sends requests only to its own origin (for its files), to the
instances you add, and to the discovery server at its address on your computer (`localhost` or
`127.0.0.1` only). It loads nothing from other hosts: no fonts, CDNs, analytics or error
reporting. The editor (Monaco) is bundled.

What is stored where:

| Data                             | Where                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| Instances, settings, profiles    | `localStorage` of the dashboard origin                                              |
| Session tokens                   | `sessionStorage` (default), or `localStorage` with "Keep sessions: In this browser" |
| Root passwords of the installers | Memory only, never stored; lost on reload                                           |

- **Passwords are never stored**, not even encrypted, and never displayed, logged or exported.
  After a reload the dashboard asks you to enter them again. The only exception is the eye button
  of a password field, which shows what you are typing until you hide it again or submit.
- **Session tokens** give root access to the installer until they expire. They are never shown or
  exported. The terminal uses the token of the instance's session, like the live status updates. Keep the default "In this tab only" on shared computers.
- **Browser password managers:** the password fields ask browsers not to save them
  (`autocomplete="off"`, no username field), but a password manager may still offer to save the
  password on its own. Decline if you do not want it stored there.
- **Passwords in profiles:** a profile may set passwords for the installed system, such as
  `root.password` and `user.password`. These are your configuration content, so the dashboard
  stores, shows and exports them with the profile. For profiles you share, use hashed passwords
  (`"hashedPassword": true` with the output of `openssl passwd -6`).
- Prefer the exact dashboard origin in `inst.cors` over `inst.cors=*`.

## Hosting and the origin for `inst.cors`

Agama only answers requests from browser origins listed in the `inst.cors` boot parameter. Add the
dashboard's **origin** to the kernel command line of every instance:

| Where the dashboard runs                     | Boot parameter                            |
| -------------------------------------------- | ----------------------------------------- |
| GitHub Pages (`https://<owner>.github.io/…`) | `inst.cors=https://<owner>.github.io`     |
| Local development server                     | `inst.cors=http://localhost:5173`         |
| Your own web server                          | `inst.cors=https://dashboard.example.org` |

- The origin is scheme, host and port only, never the path. For GitHub Pages it is
  `https://<owner>.github.io`, and that also allows every other Pages site of the same owner. A
  custom domain gives the dashboard an origin of its own.
- The dashboard always shows its own origin in the masthead, so you can copy it.
- `inst.cors=*` allows any web site to talk to the instance. Use it only for testing.

The production build in `dist/` (`npm run build`) is a set of static files with relative paths. It
works from any sub-path on any static HTTP(S) server, which is useful in air-gapped networks.
Opening `index.html` directly from disk (`file://`) is not supported.

If you host it yourself, you can also send a `Content-Security-Policy: frame-ancestors 'none'`
header to prevent embedding. GitHub Pages cannot set headers, and browsers ignore
`frame-ancestors` in the page's own CSP meta tag.

## Certificates

Unless an instance is given a certificate, Agama generates a **new self-signed certificate on
every boot**. Browsers fail every request to an untrusted certificate, and a web page cannot
accept one on your behalf. So for each instance:

1. Open `https://<instance>/api/ping` in a new tab.
2. Accept the browser's certificate warning.
3. Return to the dashboard and retry.

You need to do this again after every reboot of the instance, and separately for each name you use
for it: accepting `agama.local` does not make its IP address trusted. Once accepted, both the HTTP
API and the WebSocket event stream work.

## Minimum Agama version and known limitations

The dashboard requires an Agama build with both of these changes. Older builds are detected and
reported as too old; they are not supported at all.

- **A1:** the CORS layer lists the allowed request headers explicitly, so browsers may send
  `Authorization`.
- **A2:** the WebSocket event stream accepts the token as `/api/ws?token=…`, because browsers
  cannot set headers on WebSocket connections.

Known limitations of the first iteration:

- **Discovery needs a helper:** browsers cannot browse mDNS, so automatic discovery needs the
  discovery server on your computer ([Finding instances automatically](#finding-instances-automatically)).
  Agama's A3 endpoint is not used.
- **Port 443 is assumed** (A4): the Agama mDNS announcement currently advertises the wrong port.
- **CPU count** (A5) is shown only if a future Agama reports it; otherwise only the CPU description.

## Local network access permission

When a public HTTPS site such as GitHub Pages talks to private IP addresses or `*.local` names,
recent browsers ask for permission. Chrome shows a one-time prompt: "Allow access to devices on
your local network". Requests to your instances, and to the discovery server on your computer,
fail until you allow it. Other browsers are introducing similar prompts.

If you denied it by mistake, allow local network access again in the browser's site settings for
the dashboard origin (in Chrome, open them from the icon left of the address bar), then reload.
A locally hosted dashboard on a private address does not trigger the prompt.

## Development

| Command                  | What it does                                                   |
| ------------------------ | -------------------------------------------------------------- |
| `npm run dev`            | Development server with hot reload                             |
| `npm run build`          | Typecheck and production build into `dist/`                    |
| `npm run preview`        | Serve the production build                                     |
| `npm run typecheck`      | TypeScript checks only                                         |
| `npm run lint`           | ESLint and Prettier checks (`npm run format` fixes formatting) |
| `npm test`               | Unit tests and mock Agama tests (Vitest)                       |
| `npm run test:coverage`  | The same with coverage thresholds                              |
| `npm run test:e2e`       | Playwright tests in Chromium and Firefox                       |
| `npm run mock-agama`     | Start a mock Agama instance                                    |
| `npm run mock-discovery` | Start a mock discovery server                                  |

### Running tests

```sh
npm test
npx playwright install chromium firefox    # once; add --with-deps on a fresh machine
npm run test:e2e
```

The e2e tests build the app, serve it from the `/agama-dashboard/` sub-path like GitHub Pages
does, and start seven mock instances on ports 9443–9449
([tests/e2e/mock-instances.json](tests/e2e/mock-instances.json)) and a mock discovery server on
port 9589. Locally they reuse servers that are already running on those ports.

Headless Chromium needs at least one system font. Without one, text in a font that failed to load
is laid out at zero height and the visibility checks fail.

### The mock Agama server

[tests/mock-agama/](tests/mock-agama/) is a mock Agama instance used by the tests and for manual
testing. It mimics the real API, the CORS behaviour of builds with and without A1 and A2, the
WebSocket event stream, the terminal endpoint (with a fake shell that knows `stty size`, `echo`,
`exit`, `kill` and `drop`), and the timing of a real installation, which was recorded from a live
instance ([fixtures/README.md](tests/mock-agama/fixtures/README.md)).

```sh
npm run mock-agama -- [options]
  --port <n>          listen port (default 9443; 0 = random)
  --host <address>    listen address (default 127.0.0.1)
  --cors <value>      inst.cors value: an exact origin, "*" (default) or "none"
  --password <p>      root password (default "agama")
  --legacy            an Agama build without A1 and A2
  --no-auth           treat every request as logged in (no login needed)
  --advertise-ip <ip> report this IPv4 address for the NICs in /api/system
  --preset <name>     initial state: initial (default), product, ready, finished
  --time-scale <f>    speed of recorded timelines, 1 = real time, 0.01 = 100× faster
  --scenario <file>   JSON scenario to run after start
  --instances <file>  JSON array of instance options; starts several instances
```

Login works like Agama: `POST /api/auth` returns the token and sets the `agamaToken` HttpOnly
cookie, which the mock accepts on every endpoint, so the Agama web UI can log in to it too (password
`agama`). With `--no-auth` it needs no login at all: `GET /api/auth` answers 200 and every
endpoint answers without a token, so the web UI starts logged in.

Tests drive the mock through its control API under `/__control/`, which is reachable only from
loopback: change the state, add or answer questions, drop WebSocket connections, simulate a hung
or unreachable instance.

### The mock discovery server

[tests/mock-discovery/](tests/mock-discovery/) mimics the discovery server's API and event stream
with a fixed list of instances, so neither the tests nor manual checks need multicast:

```sh
npm run mock-discovery -- [options]
  --port <n>            listen port (default 9580; 0 = random)
  --fake <file>         initial instances, as for the real server's --fake option
  --scan-ms <n>         duration of a scan (default 3000)
  --allow-origin <o>    allowed origin (default "*")
```

For example, with mock instances on ports 9447 and 9448:
`npm run mock-discovery -- --fake tests/e2e/discovery-instances.json`. `POST /__control/instances`
replaces the list and sends the matching events.

### CI and deployment

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the typecheck, lint,
unit tests with coverage, build, and the e2e tests in Chromium and Firefox. On a push to `main`,
after all of them pass, it publishes `dist/` to GitHub Pages.

## License

[GPL-2.0-or-later](LICENSE), like the Agama sources.
