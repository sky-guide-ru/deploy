# Browser smoke

Install the pinned browser tools with `npm ci` and `npx playwright install chromium`.
Build the sibling web repository and create a synthetic profile as described in CONTRIBUTING.md.
`npm run e2e` runs the full library-based smoke and the focused Playwright Test regression.
Missing Playwright now fails instead of reporting a skipped run as success.

Environment:

- `API_DIR`, `WEB_DIST`, `DATA_DIR`: optional paths to the local server, built frontend and synthetic data.
- `E2E_URL`: use an already running test server instead of starting one.
- `E2E_ARTIFACTS`: screenshots, failure metadata and traces of failing contexts. The focused test also writes an HTML report.
- `npm run e2e:gear`: run only the Gear image-fallback regression.

The shared context setup seeds `sb-psurvey-ask` with the same `{ asked, until }`
state written by the invitation's «Позже» button. It does not mark the survey completed,
read site news, change cookies or disable the survey API. A separate clean guest test
checks that the real invitation appears and that postponing it survives a reload.

Election data can be absent at startup and arrive later. Before passing each unchanged
`/v1/election` response to the browser, the setup records its notification keys in
`sb-election-pop`. Site news is still tested normally, using its specific accessible
label rather than the shared `.news-pop` class.

Other interaction fixes: click a step's number instead of its nested interactive text;
scroll the chart into view before drawing; use instant scrolling for synchronous tile
hit testing. These changes do not force clicks through overlays or change the website.

## Temporary Gear annotation

[web#126](https://github.com/sky-guide-ru/web/issues/126): in the old mobile layout,
a fallback head image causes exactly 18 px of overflow at 320 px. The focused test
uses `test.fixme` only for that reproduced shape; other overflow values still fail.
No other smoke scenario is skipped. On the fixed web build the condition is false
and the same test passes with all assertions active. Remove the temporary annotation
once the web fix is available on main; no merge is performed by the test workflow.

CI runs the same commands on `ubuntu-latest`, keeping the existing runner policy.
The optional workflow-dispatch `web_ref` input tests an unmerged web branch without
changing the default PR run against web/main. Artifacts are attached to the run.
