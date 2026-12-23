# API Interceptors

Wrappers around `cy.intercept()`, one file per endpoint, so specs mock the API the same way and
type their replies with the generated client. Import from the endpoint's own file; there is no
barrel.

## Default replies

`defaults.interceptors.ts` gives every test a quiet engine with no devices; `support/e2e.ts`
registers it. See [E2E_TESTS.md](../../../E2E_TESTS.md#default-replies) for what it answers. Its
catch-all 404 must stay first, so that it only catches what nothing else mocks.

To override a default, define your intercept in the spec: the most recently defined match wins.

## Files

| File                              | Mocks                                                  |
| --------------------------------- | ------------------------------------------------------ |
| `findDevices`                     | Device discovery, with error variants                  |
| `reconnectDevice`                 | Reconnect                                              |
| `getSettings`, `midiSettings`     | Settings                                               |
| `getDirectory`                    | Folder listing, from a `MockFilesystem` or given files |
| `getFileContent`                  | A file's bytes                                         |
| `search`                          | Search                                                 |
| `launchFile`, `launchRandom`      | Launch                                                 |
| `saveFavorite`, `removeFavorite`  | Favorites                                              |
| `indexStorage`, `indexAllStorage` | Indexing                                               |
| `djLibrary`                       | Sets, tune memory and the current set, held in memory  |

Each file is named `<name>.interceptors.ts`.

## Using one

```typescript
import {
  interceptGetDirectory,
  waitForGetDirectory,
} from '../../support/interceptors/getDirectory.interceptors';

interceptGetDirectory({ filesystem });
cy.visit(url);
waitForGetDirectory();
```

Most accept an options object; common keys are `errorMode`, `statusCode`, `errorMessage` and
`responseDelayMs`. Each file's `...Options` type lists its own.

## Writing one

Define an `EndpointDefinition` and reply through the primitives in
`primitives/interceptor-primitives.ts`:

```typescript
export const RECONNECT_DEVICE_ENDPOINT: EndpointDefinition = {
  method: 'POST',
  pattern: '/api/devices/*/reconnect',
  alias: 'reconnectDevice',
};

interceptSuccess(RECONNECT_DEVICE_ENDPOINT, response);
interceptSuccess(RECONNECT_DEVICE_ENDPOINT, response, 1500); // delayed
interceptError(RECONNECT_DEVICE_ENDPOINT, 502, 'Bad Gateway'); // ProblemDetails body
```

- Patterns start with `/api/` and name no host or port.
- `*` does not cross a `/`. End a pattern with `*` when the request carries a query string.
- Use a custom `cy.intercept` handler only when the reply depends on the request.
- Add a helper only when a spec uses it.
