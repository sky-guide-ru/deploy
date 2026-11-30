# Account regression suite

`npm run e2e:accounts` starts the API with a synthetic game fixture and a localhost-only account test host. The host
uses the real API authentication/account modules and the built React app; Discord and Hypixel identity lookups are
injected. No real OAuth credentials, Discord messages, roles or production writes are involved.

Chromium and WebKit both run at 320 px. RU/EN checks cover guest persistence, profile isolation, Fairy Souls, migration
of two profiles, offline/reconnect, a fresh device, clearing a saved checkbox, mismatched Discord and password owner
access. The existing smoke and Gear regression still run before these checks.

The workflow accepts `web_ref`, `api_ref` and `core_ref` for a matching cross-repository test. During this feature's PR,
it checks the matching feature branches and packs core from that checkout into the test installs. This is a CI-only
preview, not a deployment or a substitute for the production tag pins. On main, normal API/web dependency pins are
used. Related PRs: [core #128](https://github.com/sky-guide-ru/core/pull/128), [api #138](https://github.com/sky-guide-ru/api/pull/138) and [web #132](https://github.com/sky-guide-ru/web/pull/132).
Merge order: core release/tag, API and web with that tag pinned, then deploy. Agents do not merge these PRs.

The smoke resets chart/lite settings only for its local synthetic account, because a fresh browser now restores
preferences from the server. This reset is disabled whenever `E2E_URL` is supplied.
