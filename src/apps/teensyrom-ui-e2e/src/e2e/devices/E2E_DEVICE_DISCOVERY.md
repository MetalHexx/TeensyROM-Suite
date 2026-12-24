# Device View Specs

What the device view shows and does, with one mocked device or none.

| Spec                              | Covers                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| `device-view-navigation.cy.ts`    | Reaching the view                                                                             |
| `device-discovery.cy.ts`          | The device card, the empty, offline, loading, error and no-storage states, long firmware tags |
| `device-power.cy.ts`              | Disable, enable and reconnect                                                                 |
| `device-refresh-connection.cy.ts` | Discovering again, and reconnecting around it                                                 |
| `device-refresh-error.cy.ts`      | Errors while discovering, including at start-up                                               |
| `device-toolbar-disabled.cy.ts`   | Which toolbar buttons are enabled                                                             |
| `device-indexing.cy.ts`           | Indexing one storage and Index All                                                            |

## Running them

From `src/`:

```bash
pnpm nx e2e:report teensyrom-ui-e2e --skip-nx-cache --spec="src/e2e/devices/*.cy.ts"
```

## Helpers and data

- `test-helpers.ts`: `navigateToDeviceView()` (clears browser storage first), `getDeviceCard()`,
  the `verify...` assertions and the toolbar and power actions.
- Indexing helpers: `support/helpers/indexing.helpers.ts`.
- Device data: [fixtures](../../support/test-data/fixtures/E2E_FIXTURES.md).
- Replies: [interceptors](../../support/interceptors/E2E_INTERCEPTORS.md). Discovery answers "no
  devices" unless a spec overrides it.
- Selectors: `DEVICE_VIEW_SELECTORS`, `DEVICE_CARD_SELECTORS` and `DEVICE_TOOLBAR_SELECTORS`.

## When a test fails

- An element is missing: check the `data-testid` still matches `selector.constants.ts`.
- Unexpected data: check the spec's intercept is defined before the visit; otherwise the default
  reply answers.
- A loading state is never seen: delay the reply with `interceptFindDevicesWithDelay()`.
