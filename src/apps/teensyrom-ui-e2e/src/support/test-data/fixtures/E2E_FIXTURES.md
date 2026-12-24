# Device Fixtures

Ready-made device replies, built with the generators and a fixed seed so every run sees the same
data. Import them from `support/test-data/fixtures`.

Each is a `MockDeviceFixture` (`fixture.types.ts`): `{ devices }`, with one device or none.

## `devices.fixture.ts`

| Fixture                    | Device                                   |
| -------------------------- | ---------------------------------------- |
| `singleDevice`             | Connected, SD and USB available          |
| `noDevices`                | None                                     |
| `disconnectedDevice`       | Connection lost, its details still known |
| `unavailableStorageDevice` | Connected, neither SD nor USB available  |

## `indexing.fixture.ts`

| Fixture                           | Device               |
| --------------------------------- | -------------------- |
| `deviceWithAvailableStorage`      | SD and USB available |
| `deviceWithUnavailableUsbStorage` | Only SD available    |
| `allStorageUnavailable`           | Neither available    |
| `noDevicesForIndexing`            | None                 |

## Using one

Tests start with `noDevices` as the default reply. Override it before visiting the page:

```typescript
interceptFindDevices({ fixture: singleDevice });
```

Do not change a fixture in place, since every test shares it. For a one-off state, build a device
with `generateDevice()` (see [E2E_TEST_GENERATORS.md](../generators/E2E_TEST_GENERATORS.md)):

```typescript
interceptFindDevices({ fixture: { devices: [generateDevice({ fwVersion: '0.9-beta' })] } });
```

Fixtures are covered by the specs beside them: `pnpm nx test teensyrom-ui-e2e`.
