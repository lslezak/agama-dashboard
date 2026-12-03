# Agama Dashboard

A browser dashboard for monitoring and controlling several
[Agama](https://github.com/agama-project/agama) installer instances at once. It is a static web
app: no backend, no account. It talks directly from your browser to each Agama instance's HTTP
API and its WebSocket event stream. Instance addresses and settings are stored in the browser's
`localStorage`.

The full design is in [SPECIFICATION.md](SPECIFICATION.md).

> **Status:** early development. Milestones M0 (project scaffold, CI, mock Agama server), M1
> (adding instances, connection diagnosis, certificate flow), M2 (login, known passwords, live
> status over WebSocket, hardware, address resolution, Open UI), M3 (profiles library and editor),
> M4 (loading profiles into instances) and M5 (installation: start, progress, reboot) are done;
> M6 (hardening: accessibility, privacy, docs) is next.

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

- **No automatic discovery** (A3): instances are added by address. Browsers cannot browse mDNS,
  and discovery needs a new Agama endpoint.
- **Port 443 is assumed** (A4): the Agama mDNS announcement currently advertises the wrong port.
- **CPU count** (A5) is shown only if a future Agama reports it; otherwise only the CPU description.

## Local network access permission

When a public HTTPS site such as GitHub Pages talks to private IP addresses or `*.local` names,
recent browsers ask for permission. Chrome shows a one-time prompt: "Allow access to devices on
your local network". Requests to your instances fail until you allow it. Other browsers are
introducing similar prompts.

If you denied it by mistake, allow local network access again in the browser's site settings for
the dashboard origin (in Chrome, open them from the icon left of the address bar), then reload.
A locally hosted dashboard on a private address does not trigger the prompt.

## Development

| Command                 | What it does                                                   |
| ----------------------- | -------------------------------------------------------------- |
| `npm run dev`           | Development server with hot reload                             |
| `npm run build`         | Typecheck and production build into `dist/`                    |
| `npm run preview`       | Serve the production build                                     |
| `npm run typecheck`     | TypeScript checks only                                         |
| `npm run lint`          | ESLint and Prettier checks (`npm run format` fixes formatting) |
| `npm test`              | Unit tests and mock Agama tests (Vitest)                       |
| `npm run test:coverage` | The same with coverage thresholds                              |
| `npm run test:e2e`      | Playwright tests in Chromium and Firefox                       |
| `npm run mock-agama`    | Start a mock Agama instance                                    |

### Running tests

```sh
npm test
npx playwright install chromium firefox    # once; add --with-deps on a fresh machine
npm run test:e2e
```

The e2e tests build the app, serve it from the `/agama-dashboard/` sub-path like GitHub Pages
does, and start seven mock instances on ports 9443–9449
([tests/e2e/mock-instances.json](tests/e2e/mock-instances.json)). Locally they reuse servers that
are already running on those ports.

Headless Chromium needs at least one system font. Without one, text in a font that failed to load
is laid out at zero height and the visibility checks fail.

### The mock Agama server

[tests/mock-agama/](tests/mock-agama/) is a mock Agama instance used by the tests and for manual
testing. It mimics the real API, the CORS behaviour of builds with and without A1 and A2, the
WebSocket event stream, and the timing of a real installation, which was recorded from a live
instance ([fixtures/README.md](tests/mock-agama/fixtures/README.md)).

```sh
npm run mock-agama -- [options]
  --port <n>          listen port (default 9443; 0 = random)
  --host <address>    listen address (default 127.0.0.1)
  --cors <value>      inst.cors value: an exact origin, "*" (default) or "none"
  --password <p>      root password (default "agama")
  --legacy            an Agama build without A1 and A2
  --advertise-ip <ip> report this IPv4 address for the NICs in /api/system
  --preset <name>     initial state: initial (default), product, ready, finished
  --time-scale <f>    speed of recorded timelines, 1 = real time, 0.01 = 100× faster
  --scenario <file>   JSON scenario to run after start
  --instances <file>  JSON array of instance options; starts several instances
```

Tests drive the mock through its control API under `/__control/`, which is reachable only from
loopback: change the state, add or answer questions, drop WebSocket connections, simulate a hung
or unreachable instance.

### CI and deployment

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the typecheck, lint,
unit tests with coverage, build, and the e2e tests in Chromium and Firefox. On a push to `main`,
after all of them pass, it publishes `dist/` to GitHub Pages.

## License

[GPL-2.0-or-later](LICENSE), like the Agama sources.
