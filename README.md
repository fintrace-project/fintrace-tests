# fintrace-tests

Tests that need the whole [fintrace](https://github.com/fintrace-project/fintrace-core) stack running. A test
that needs only one service lives in that service's repository.

| Directory | What is there |
| --- | --- |
| [`smoke/`](smoke) | API checks against each service, in Go |
| [`browser/`](browser) | User journeys through the web UI, with Playwright |
| [`dumps/`](dumps) | Synthetic data to import; never real financial history |
| [`dumpgen/`](dumpgen) | `fintrace-dumpgen`, which writes those dumps, in Go |

## Quick start

The easiest way to run everything is from the developer workspace, a private repository that clones all the
services, this one as `tests/`, and starts them together. From its root:

```bash
./run-local.sh -d         # start the stack
./run-smoke-tests.sh      # every smoke suite, unattended
./run-web-ui-tests.sh     # the browser tests; you sign in once by hand
```

Every test creates its own workspace and deletes it afterwards, even when it fails.

CI here only builds the tests, runs their own unit tests and checks formatting. It never runs a suite, since
that needs a live stack.

## Smoke tests

There are three suites:

- **`fintrace-core`**: accounts, categories, operations, transfers and balances, and a workspace's life from
  creation to deletion.
- **`fintrace-mok-importer`**: imports the synthetic dump and compares every balance in Core.
- **`fintrace-bff`**: sign-in redirects, security headers, routing and cross-origin refusal, then an import and
  a first expense, all through the BFF.

To run one directly:

```bash
cd smoke
go run ./cmd/fintrace-smoke --app fintrace-core --env-file ../../infra/.env \
  --db postgres://fintrace@127.0.0.1:5432/fintrace
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--app` | required | The suite to run, by the names above |
| `--url` | the app's local port | Its address: Core 8080, the importer 8090, the BFF 8100 |
| `--core-url` | `http://localhost:8080` | Core, for suites that also read through it |
| `--dumps` | `../dumps` | The synthetic dumps |
| `--dump-size` | `S` | The dump the importer's and the BFF's suites import: `S`, `M`, `L`, `XL`, `XXL` or `XXXL`, the last to be refused |
| `--env-file` | none | A `KEY=VALUE` file; variables already set win over it |
| `--db` | none | PostgreSQL address for the checks behind the API; without it they are skipped |
| `--public-origin` | same as `--url` | The BFF's `BFF_PUBLIC_ORIGIN`, when you reach it at another address |
| `--tz` | `America/New_York` | The caller's time zone, used for the times it sends |
| `--log-level` | `warn` | `info` logs every call; `debug` adds headers and bodies, secrets masked |

The tests sign in as the `fintrace-test` client, so they need `FINTRACE_OAUTH2_ISSUER_URI` and
`FINTRACE_TEST_CLIENT_SECRET`, plus `POSTGRES_PASSWORD` when the `--db` address has no password.

Exit status: 0 when everything passed, 1 when a check failed or no token could be obtained, 2 for wrong usage.

`smoke/` also builds `fintrace-compare`, which compares the balance report of the bot that fintrace replaces
with Core's figures. The workspace's `./compare` runs it.

## Browser tests

These run in Playwright's own Docker image with a phone's screen size, so you need neither Node nor a browser.

```bash
./run-web-ui-tests.sh                        # from the workspace root
./run-web-ui-tests.sh --spec heatmap         # one file; repeat the flag for more
./run-web-ui-tests.sh --no-logout            # stay signed in for the next run
./run-web-ui-tests.sh -- --grep placeholder  # anything after -- goes to Playwright
```

**You sign in by hand**, so no password is stored anywhere. A browser window opens at the sign-in page; sign
in within five minutes as a test user who has only the `fintrace:user` role. The tests then run without a window.

To run unattended, set `FINTRACE_TEST_USERNAME` and `FINTRACE_TEST_PASSWORD` in the shell, from a secret
manager and never from a file:

```bash
FINTRACE_TEST_USERNAME=<user> FINTRACE_TEST_PASSWORD="$(pass show fintrace/test)" ./run-web-ui-tests.sh
```

Each `*.spec.ts` file covers one area:

| Area | Files |
| --- | --- |
| Entering money | `operations`, `transfers`, `planned`, `swipes`, `tab-bar-add`, `operation-form-categories`, `recent-use`, `time-zones` |
| Reading it back | `overview`, `operations-page`, `feed`, `feed-filters` |
| Accounts and categories | `accounts`, `anchors`, `categories`, `names`, `currency-picker` |
| Statistics | `statistics`, `statistics-summary`, `statistics-categories`, `statistics-years`, `heatmap` |
| Workspaces | `workspaces`, `workspace-wizard`, `entry` |

`sign-in.setup.ts` always runs first and `sign-out.last.ts` last, because all the tests share one session.

**When a test fails**, its trace is in `browser/test-results/`. Open it with
`npx playwright show-trace <trace.zip>`.

To check formatting and types without installing Node:

```bash
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD/browser":/w -w /w \
  mcr.microsoft.com/playwright:v1.66.1-noble bash -c 'npm ci && npm run format:check && npm run typecheck'
```

The image's version must match `@playwright/test` in `browser/package.json`.

## Test data

`dumps/mok/` holds synthetic exports of the MOK app in three sizes, S (6 months), M (1 year) and L (5 years), each
with the state Core should reach after importing it.
[`dumps/mok/README.md`](dumps/mok/README.md) explains how it was made and checked.

## Licence

No licence has been chosen yet, so all rights are reserved.
