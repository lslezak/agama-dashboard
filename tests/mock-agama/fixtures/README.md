# Mock Agama fixtures

Recorded on 2026-12-03 from a live Agama instance: a VirtualBox VM with a 64 GiB disk and 4 GiB RAM,
Agama built from commit `7a54e553d`, which includes changes A1 and A2. They are kept as recorded,
except that every root password value is replaced by `fixture-root-password`.

| File | Content |
|---|---|
| `system.initial.json` | `GET /api/system` of a freshly booted instance, recorded after a reboot. No `storage` and no `bootloader`: they appear only after a product is selected |
| `extended_config.initial.json` | `GET /api/extended_config` of a freshly booted instance: no `product`, no `storage` |
| `system.product.json` | `GET /api/system` after selecting the Tumbleweed product. The disk has a leftover encrypted partition from earlier tests. Used by every preset except `initial` |
| `extended_config.product.json` | `GET /api/extended_config` after selecting the product. Used by every preset except `initial` |
| `storage_model.json` | `GET /api/private/storage_model`: the default storage model of the product, `/` on Btrfs with snapshots plus swap on `/dev/sda`. Used by every preset except `initial`, which serves `null` like an instance without a product |
| `preset-initial.json` | `status`, `config`, `issues`, `questions`, `proposal` of a freshly booted instance: no product, issues `noProduct` and `noAuth` |
| `preset-product.json` | the same after `PATCH /api/config {"update":{"product":{"id":"Tumbleweed"}}}`. Only `noAuth` remains, and the proposal includes `storage.actions` |
| `preset-ready.json` | the same after also setting the root password. No issues, so the instance is ready to install |
| `preset-finished.json` | the same after the installation, with `stage: "finished"` |
| `recordings/select-product.events.json` | WebSocket events caused by selecting the product. Storage activation asked a LUKS question (`QuestionAdded`), which was skipped about 60 s later (`QuestionAnswered`) |
| `recordings/set-root-password.events.json` | WebSocket events caused by setting the root password: a burst of 58 events in 1.4 s |
| `recordings/install.events.json` | WebSocket events of a full installation (`POST /api/action {"install":null}`), from `StageChanged: installing` to the last `TaskFinished`. 1756 events in 573 s, 1723 of them software `ProgressChanged`, peaking at 28 events/s |
| `recordings/install.status.json` | `GET /api/status`, polled every 2 s during the same installation. Only changes were kept |

Recording format: `[{ "t": <ms since the first event of the recording>, "event": <event> }]`, and
`[{ "t": <ms>, "status": <status> }]` for the status timeline.

Facts observed while recording, which the mock reproduces:

* `GET /api/proposal` echoes the root password in plain text (`users.root.password`), and
  `GET /api/config` returns it as configured (`root.password`, `hashedPassword: false`).
* `GET /api/system` has no `storage` and no `bootloader` until a product is selected.
* `GET /api/private/storage_model` returns `null` until a product is selected.
* The status events carry the full change: applying `install.events.json` in order reproduces
  every snapshot in `install.status.json`. The order of `tasks[]` in `GET /api/status` is
  arbitrary; progresses keep the position of their first event.
* After a finish action (`reboot`), the server closed the WebSocket by closing the TCP connection,
  without a WebSocket close frame (browser close code 1006). `/api/ping` failed from then on.
* No WebSocket ping frames are ever sent.
