# Test Data Generators

Functions that build API DTOs for mocked replies.

| File                    | Functions                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `device.generators.ts`  | `generateDevice`, `generateCartStorage`                                                                                      |
| `storage.generators.ts` | `generateFileItem`, `generateGamesDirectory`, `generateMusicianDirectory`, `generateImagesDirectory`, `createMockFilesystem` |

`createMockFilesystem(seed)` returns a `MockFilesystem`, which the directory, launch and favorite
interceptors answer from.

## Seeded data

Import `faker` from `../faker-config`, never from `@faker-js/faker`, so that the same seed gives the
same data on every run. Call `faker.seed(...)` first when a test depends on exact values.

## Devices

`generateDevice(overrides?)` returns a connected, compatible C64 with SD and USB available. State
what a test depends on rather than relying on a random value:

```typescript
const offline = generateDevice({ isConnected: false, deviceState: DeviceState.ConnectionLost });
```

Nested objects such as `sdStorage` are replaced whole, not merged.

For the common states, use the [fixtures](../fixtures/E2E_FIXTURES.md). A scenario has one device or
none.

## Unit tests

`pnpm nx test teensyrom-ui-e2e`
