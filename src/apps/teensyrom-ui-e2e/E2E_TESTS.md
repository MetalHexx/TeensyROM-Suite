# E2E Test Suite Overview

Cypress tests for the TeensyROM UI. Every API reply is mocked in the browser, so the suite needs
no backend and no cartridge. It runs against a static production build of the app.

## Layout (`src/`)

| Path                    | Holds                                                         |
| ----------------------- | ------------------------------------------------------------- |
| `e2e/app.cy.ts`         | App start-up                                                  |
| `e2e/devices/`          | Device view specs and their `test-helpers.ts`                 |
| `e2e/player/`           | Player link and favorite specs and their `test-helpers.ts`    |
| `e2e/dj-mixer/`         | DJ mixer specs                                                |
| `e2e/poc/`              | DJ player proof-of-concept specs                              |
| `support/e2e.ts`        | Loaded before every spec: default replies and MIDI permission |
| `support/interceptors/` | `cy.intercept()` wrappers, one file per endpoint              |
| `support/helpers/`      | Alert and indexing helpers                                    |
| `support/constants/`    | Selectors, routes, storage paths, viewports and timeouts      |
| `support/test-data/`    | Fixtures, generators and the mock filesystem, with unit tests |

Further reading:

- [Interceptors](./src/support/interceptors/E2E_INTERCEPTORS.md)
- [Constants and selectors](./src/support/constants/E2E_CONSTANTS.md)
- [Fixtures](./src/support/test-data/fixtures/E2E_FIXTURES.md)
- [Generators](./src/support/test-data/generators/E2E_TEST_GENERATORS.md)
- [Device specs](./src/e2e/devices/E2E_DEVICE_DISCOVERY.md)

## Default replies

`support/e2e.ts` calls `interceptDefaults()` before every test, so each test starts with a complete,
quiet engine:

| Request                  | Default reply                                                    |
| ------------------------ | ---------------------------------------------------------------- |
| Settings                 | Saved settings, with launch at start-up on and random launch off |
| MIDI settings            | Nothing saved, saves accepted                                    |
| DJ library               | An empty library                                                 |
| Device discovery         | No devices                                                       |
| Directory listing        | An empty folder                                                  |
| Live-update hubs         | Held open, so they stay "connecting"                             |
| Any other `/api/...` URL | 404                                                              |

It also reports the browser's MIDI permission as `prompt`, so the app does not try to reach a MIDI
system at start-up.

### Overriding a default

Cypress uses the most recently defined matching intercept, so a spec only mocks what it needs,
before it visits the page:

```typescript
import { interceptFindDevices } from '../../support/interceptors/findDevices.interceptors';
import { interceptGetSettings } from '../../support/interceptors/getSettings.interceptors';
import { singleDevice } from '../../support/test-data/fixtures';

beforeEach(() => {
  interceptFindDevices({ fixture: singleDevice });
  interceptGetSettings({ appSettings: { firstTimeSetup: true } });
  cy.visit(APP_ROUTES.player);
});
```

A request that no intercept matches gets the 404. Mock it rather than letting it reach the static
server, which cannot answer it.

## One device

A scenario has one device or none. Use `singleDevice` unless the device's state is what is under
test; the other fixtures and `generateDevice()` cover those states. The suite does not test several
devices at once.

## Running the tests

From `src/`:

```bash
# The whole suite against a production build, with a JSON report
pnpm nx e2e:report teensyrom-ui-e2e --skip-nx-cache

# One spec or folder, relative to apps/teensyrom-ui-e2e
pnpm nx e2e:report teensyrom-ui-e2e --skip-nx-cache --spec="src/e2e/player/*.cy.ts"

# Interactive runner, against the dev server
pnpm nx open-cypress teensyrom-ui-e2e

# Unit tests for the test data
pnpm nx test teensyrom-ui-e2e
```

`e2e:report` is a cached target: without `--skip-nx-cache`, Nx can replay an earlier result instead
of running the tests. A full run takes about 6 minutes and needs port 4200. It serves the build
itself, so stop any dev server on that port first, and avoid other heavy work beside it.

## Reports

| Output      | Path (under `apps/teensyrom-ui-e2e/`)                   |
| ----------- | ------------------------------------------------------- |
| JSON report | `dist/cypress/apps/teensyrom-ui-e2e/reports/index.json` |
| Screenshots | `dist/cypress/apps/teensyrom-ui-e2e/screenshots/`       |

The report is Mochawesome JSON: `stats` holds the totals, and each entry under
`results[].suites[]` lists its `tests[]` with `state`, `err.message` and `err.estack`. Videos are
off.

## Writing tests

- Put selectors, routes and paths in `support/constants/`. Prefer `data-testid` attributes, added
  where a component is used.
- Define intercepts before `cy.visit`.
- Wait on an alias (`cy.wait('@findDevices')`) or a retried `.should()`, never a fixed delay.
- Assume a production build: Angular's debug API (`window.ng`) is not there.
- Each test sets up its own state and does not depend on another.
- Delete a helper, selector, fixture or interceptor when its last user goes.

## API contract

Response types come from the generated client, `@teensyrom-nx/data-access/api-client`. The spec it
is generated from is `apps/api/src/TeensyRom.Api/api-spec/TeensyRom.Api.json`. Intercept patterns
start with `/api/` and name no host, because the app's API origin differs between a development
serve and a static build.
