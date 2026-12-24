# E2E Constants and Selectors

Infrastructure details that more than one test relies on live here, so a change to the app is made
in one place. Specs describe behaviour, helpers act through these constants.

| File                      | Holds                                            |
| ------------------------- | ------------------------------------------------ |
| `selector.constants.ts`   | DOM selectors and state classes, grouped by area |
| `app-routes.constants.ts` | `APP_ROUTES`                                     |
| `storage.constants.ts`    | Paths and files of the mock filesystem           |
| `test.constants.ts`       | Viewports, timeouts and mock filesystem seeds    |
| `alert.constants.ts`      | Alert severities and their icons                 |

Import from the file itself:

```typescript
import { APP_ROUTES } from '../../support/constants/app-routes.constants';
import { DEVICE_CARD_SELECTORS } from '../../support/constants/selector.constants';
```

Endpoint patterns are not here: each is defined beside its interceptor (see
[E2E_INTERCEPTORS.md](../interceptors/E2E_INTERCEPTORS.md)).

## Selectors

- Prefer a `data-testid`, added where a component is used rather than inside a reusable component.
- Do not select by an `aria-label` that is a sentence of help text; it changes with the wording.
- For a button inside `lib-icon-button`, put the test id on the component and select its `button`:
  `[data-testid="next-button"] button`.
- The player toolbar renders a desktop and a tablet layout; pick the `:visible` one when both match.
- The favorite icon is always `favorite`. Its state is the class `filled` or `outlined`.
