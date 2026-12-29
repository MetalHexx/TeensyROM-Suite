# Repository Guidelines

TeensyROM Suite is a set of apps for the [TeensyROM](https://github.com/SensoriumEmbedded/TeensyROM) cartridge, which holds a Commodore 64's games, demos, SID tunes and images. The suite puts that whole library a click, a command or a sentence away, and plays it on a real C64: browse, search and launch, stream and auto-play, copy files to the cart, script it from a terminal, ask an AI for a set, or DJ with real C64s as decks. Every app is a client of one local service, Trom API, so they all work with the same carts at once, on Windows, macOS, Linux and Raspberry Pi.

Stack: **.NET 11 Web API + Angular 22 (Nx monorepo)**. This directory (`src/`) is the Nx workspace root: run `pnpm` and `nx` from here.

Deeper knowledge: the product docs in [`docs/`](../docs/README.md) (what each app does; [contributing](../docs/contributing.md) builds from source), and the developer skills in `.claude/skills/` for layers and coding standards: `architecture-overview`, `backend-architecture`, `state-standards`, `service-standards`, `testing-standards`, `ui-component-coding-standards`, `style-guide`, `nx-library-standards`. Load the one that matches your task.

## Apps

- **Trom UI** — `apps/teensyrom-ui` (Angular). Cypress e2e: `apps/teensyrom-ui-e2e`.
- **Trom Terminal** — `apps/cli`, the `trom` client (.NET 11, `TeensyRom.Cli.sln`). See [Trom CLI](#trom-cli-trom).
- **Trom API** — `apps/api/TeensyRom.Ui.sln`; project `apps/api/src/TeensyRom.Api` (RadEndpoints, MediatR, SignalR). Scalar docs at `/scalar/v1`.
- **Trom Agent** — `plugins/trom-agent/`, the user-facing Claude Code plugin (`/trom` skill), not the developer skills. Its version moves with `apps/Version.props`: bump `claude/.claude-plugin/plugin.json` and the `Agent version: {version}` line under `## Version` in `claude/skills/trom/SKILL.md` in the same commit (a CLI test fails on drift). Marketplace copies follow each release (`release` skill, Step 7).
- **Desktop app** (experimental) — `apps/teensyrom-desktop`, plain Electron `.cjs` files, not an Nx project. A window around Trom UI that spawns its own self-contained Trom API on a private loopback port, with `TEENSYROM_DATA_DIR` under the OS user-data folder, so it shares neither port nor data home with the engine `trom` manages (`trom api status` does not see it). Both go after the same carts: stop the engine before running it. Its README covers the shell itself.
- **Product page** — `site/`, not an Nx project; see `site/AGENTS.md`.
- Also: `apps/asid-sender` (see Frontend), `apps/packaging`.

## Trom CLI (`trom`)

- Run `trom init` first: it reports engine, web UI, devices, index state and commands. The `cli` skill has the rest.
- `trom engine start|status|stop` manages the API (`trom api` is an alias); `start` exits 3 if it can't start. `trom ui [--no-open]` starts the API if needed and opens the UI. `trom update [--check]` updates an installed suite; a source build is refused only when a newer release exists (update it with git). `--json` gives machine output.
- A source engine is built and run as Release; `TROM_ENGINE_CONFIGURATION=Debug` switches it.
- In a source build, commands that ensure the engine is running compare a stamp the CLI recorded when it last launched one (git HEAD, a hash of uncommitted changes under `apps/api`, the build configuration) with the tree, and restart the engine when they differ. `trom api status` only probes. A hand-launched API is never recorded, so it is replaced unless the record already matches.
- `trom init` says the web UI isn't served: `apps/api/src/TeensyRom.Api/wwwroot` is gitignored, so a fresh clone or worktree lacks it. Create the folder, run `pnpm run build:frontend` from `src/` (needs `pwsh` and a built SIDablist), then `trom api stop` and `trom api start`.

## Backend (.NET)

Projects in `apps/api/src/`:

- `TeensyRom.Api` — endpoints, SignalR hubs, OpenAPI/Scalar
- `TeensyRom.Core` — domain models, commands/queries, business logic
- `TeensyRom.Core.Device` — device connection and lifecycle
- `TeensyRom.Core.Serial` — serial communication with the hardware
- `TeensyRom.Core.Storage` — file system and storage
- `TeensyRom.Core.Audio` — host audio capture and Opus streaming
- Tests are sibling projects named `*.Tests`, `*.Tests.Unit` or `*.Tests.Integration`.

Endpoints: `Endpoints/[Domain]/[Action]/[Action]Endpoint.cs` + `[Action]Models.cs`, for example `Endpoints/Files/GetDirectory/GetDirectoryEndpoint.cs`.

Notes:

- CORS is permissive (any origin, with credentials), via `AddUiCors`/`UseUiCors`.
- Rate limiting is opt-in per endpoint through a named policy (only device discovery, full scans).
- Packaged assets sync into the home's `Assets` folder once per engine version.
- Firmware must report its boot state (the version reply's `Boot:` line; fork branch `boot-complete-flag`, pending upstream). After a reset from full firmware the API stays silent until the C64 menu's SID token, then waits for `Boot: complete`.
- `Connection:PreferredTransport` (default `Tcp`) orders the start and reconnect occasions' cached-endpoint attempts, and picks the survivor when a scan finds a unit on both.
- Engine data lives in `~/.teensyrom/api` (`TEENSYROM_DATA_DIR` moves it), plus transient temp files elsewhere. Tests use a throwaway home, except the local-only Storage integration suites, which keep a `TEENSYROM_DATA_DIR` you set. A build never touches the home.
- On Windows, stop a running engine before rebuilding it: `trom api stop`, or `dotnet run --project apps/cli/src/TeensyRom.Cli -- api stop`.

### SignalR

- `/api/logHub` — `Subscribe`/`Unsubscribe`; lines arrive as `LogProduced`.
- `/api/audioHub` — `StreamAudio` streams Opus frames; `StartCapture`/`StopCapture`/`GetDevices`/`IsStreaming` control capture.
- `/api/transferHub` — `Subscribe`/`SubscribeAll`/`Unsubscribe`/`UnsubscribeAll`; snapshots arrive as `JobSnapshot`.
- `/api/indexHub` — broadcast-only. `IndexStatusChanged { deviceId, storageType, indexed }` fires when a storage's last-fully-indexed time is set, changed or cleared. `IndexStarted` / `IndexFinished` announce every whole-storage and Index All run; `GetActiveRuns` (and `GET /api/files/index/active`) lists the runs in flight. `IndexRequest` / `IndexAllRequest` take an optional `clientRunId` (up to 64 characters) that is echoed back so a page can tell its own run from another client's. Client: `IndexHubService`, `IndexStatusTracker`; `DeviceStore` keeps the queue of index dialog groups.
- Infrastructure services own hub lifecycle and reconnection.

## Frontend (Angular/Nx)

Clean Architecture, enforced by ESLint `scope:*` / `feature:*` tags (`eslint.config.mjs`); boundary violations fail the build. Run `pnpm nx lint` before committing; `pnpm nx graph` shows the dependency graph.

- **domain** (`libs/domain`) — pure contracts/models; no dependencies.
- **application** (`libs/application`) — NgRx Signal Stores, use cases. Uses domain and shared libs (`libs/utils`, `libs/asid-sender-protocol`).
- **infrastructure** (`libs/infrastructure`) — service implementations, HTTP/SignalR clients. Uses application, domain, shared libs and `libs/data-access/*`.
- **features** (`libs/features/{devices,dj-mixer,file-transfer,player,settings,theme}`) — smart components. Use application, domain and shared libs (including ui). **Features cannot import each other**; share through the application layer.
- **ui** (`libs/ui/{components,styles}`) — logic-free presentational components; `scope:shared`, may use domain and `libs/utils`. Check the component library before adding one.
- **app** (`libs/app`, `apps/teensyrom-ui`) — composition root: bootstrap, navigation, shell.
- **data-access** — `api-client` (generated OpenAPI client for the web) and `asm-64-client` (`pnpm run generate:asm-64-client`).
- **utils** (`libs/utils`) — shared utilities.
- **testing** (`libs/testing/{fixtures,app-mocks}`) — test-only.
- **poc** (`libs/poc/dj-player`) — throwaway spike; only the app imports it.
- **asid-sender** (`apps/asid-sender`) + **asid-sender-protocol** (`libs/asid-sender-protocol`) — the DJ mixer's hidden sender page and the message/address/time/token contract it shares with the app. The page may import only the protocol library, so it loads none of the app.

Dependency injection: domain defines the contract and token, infrastructure implements it, application consumes the token (never the concrete class).

```typescript
// libs/domain/src/lib/contracts/device.contract.ts
export const DEVICE_SERVICE = new InjectionToken<IDeviceService>('DEVICE_SERVICE');

// libs/infrastructure/src/lib/device/providers.ts
export const DEVICE_SERVICE_PROVIDER = {
  provide: DEVICE_SERVICE,
  useClass: DeviceService,
  deps: [DevicesApiService, ALERT_SERVICE],
};

// libs/application/src/lib/device/device-store.ts: signalStore(...)
withMethods((store, deviceService: IDeviceService = inject(DEVICE_SERVICE)) => ({ /* ... */ }));
```

Layout:

- Contracts and models: `libs/domain/src/lib/{contracts,models}` (`*.contract.ts`).
- Stores: `libs/application/src/lib/<domain>/*-store.ts`.
- Infrastructure: `libs/infrastructure/src/lib/<domain>/` — `*.service.ts`, `providers.ts` (DI bindings). Always map API DTOs ↔ domain models here: `domain.mapper.ts` plus a few per-domain `*.mapper.ts`. Application and features never import the generated API client.
- Features: `libs/features/<feature>/`.

Style:

- EditorConfig: 2 spaces. Prettier: single quotes, width 100, trailing commas `es5`.
- Standalone components, `input()`/`output()` (not `@Input`/`@Output`), `@if`/`@for`/`@switch` (not `*ngIf`/`*ngFor`/`*ngSwitch`).
- Prefer NgRx Signal Store, SCSS modules, Angular Material.
- Components are `OnPush` and the app has no zone.js: anything on screen lives in a signal or an input; code that needs the new page waits with `afterNextRender`, not a timer.
- Kebab-case files, PascalCase classes, barrel exports (`index.ts`).

### SIDablist (sibling repo)

- `@sidablist/{core,asid,analysis,tunes}` are not published: they are `file:`/`link:` dependencies on a sibling repo at `../../SIDablist` (next to this repo's root; path relative to `src/`). Users: `libs/application`, `libs/infrastructure` (DJ) and `libs/poc/dj-player`.
- They resolve through each package's `dist/`, which `pnpm install` doesn't build. **A fresh checkout or worktree must bootstrap first**, on every branch:
  1. In `SIDablist`: `pnpm install`, then `pnpm -r run build`. Clone it as a sibling if missing (see the repo registry).
  2. Here, in `src/`: `pnpm install`.
- `Could not resolve "@sidablist/core"` or `TS2307: Cannot find module '@sidablist/core'` means no bootstrap, not a code bug.
- After editing SIDablist: rebuild it, then reinstall here (a `file:` dependency is snapshotted at install). `prestart` clears `.angular/cache` and `.nx/cache` on each `pnpm start`.
- Nx's task cache is not only in `.nx/cache`: all checkouts of this repo can share one outside it, and Nx does not see files outside the workspace. So `scripts/hash-sidablist.mjs` hashes the built libraries, and `sharedGlobals` in `nx.json` makes that hash an input of every task, so a rebuilt library is never answered with output from the old one.

## Commands

- Install: `pnpm install` (bootstrap SIDablist first).
- Serve UI: `pnpm start` (`nx run teensyrom-ui:serve`, port 4200). Build: `pnpm nx build teensyrom-ui`. Static preview: `pnpm nx run teensyrom-ui:serve-static`.
- Frontend tests (Vitest; `libs/domain` runs Jest): `pnpm nx test <project>`. Lint/format: `pnpm nx lint`, `pnpm run format`.
- Browser tests (Cypress, against a production build, no engine): `pnpm nx e2e:report teensyrom-ui-e2e --skip-nx-cache`; see [`E2E_TESTS.md`](apps/teensyrom-ui-e2e/E2E_TESTS.md).
- Infrastructure integration specs: `pnpm nx run infrastructure:test:integration`. The `device/` specs need Trom API up on 10213; the target is not in CI.
- Frontend check, as CI runs it: `pnpm nx affected -t lint test --exclude='TeensyRom.*,teensyrom-ui-e2e'`. The `TeensyRom.*` projects are .NET; `nx run-many` without that exclude also runs their tests, including the .NET integration suites.
- API: build with `dotnet build` on `apps/api/TeensyRom.Ui.sln`. From `apps/api/src/TeensyRom.Api`, `dotnet test` runs nothing: tests are sibling projects. Nx wraps them too (`@nx/dotnet`).
- API tests, as CI runs them: `pnpm nx run-many -t test --projects=TeensyRom.Core.Tests,TeensyRom.Core.Storage.Tests,TeensyRom.Core.Serial.Tests.Unit,TeensyRom.Api.Tests.Unit`, plus `dotnet test apps/api/src/TeensyRom.Api.Tests.Integration` with no filter (`.github/workflows/pr-backend-checks.yml`). It starts the API with fake devices or none, so it is safe to run while a TeensyROM is attached or in use. `TeensyRom.Core.Storage.Tests.Integration` needs local data files, not a device.
- Desktop app (from `src/`): `pnpm desktop:start` builds the UI and a host-platform self-contained API publish, then opens it; `pnpm desktop:package` makes an installer and `pnpm desktop:package:dir` an unpacked build. It publishes the API in Release, so stop a running engine first (Windows locks the files).
- CLI (from `src/`): build `dotnet build apps/cli/TeensyRom.Cli.sln`; unit `dotnet test apps/cli/src/TeensyRom.Cli.Tests`; real-engine `dotnet test apps/cli/src/TeensyRom.Cli.Tests.Integration` (it starts a real engine that scans for attached devices, so not during bench work).
- Toolchain: the .NET 11 SDK (root `global.json` pins 11.0.100; no previews), which includes the .NET 11 runtime the `net11.0` projects run and test on. `pwsh` is needed by `build:frontend` and `generate:cli-api-client`. Full prerequisites: [`docs/contributing.md`](../docs/contributing.md).
- OpenAPI spec: `dotnet build apps/api/src/TeensyRom.Api/TeensyRom.Api.csproj` writes `apps/api/src/TeensyRom.Api/api-spec/TeensyRom.Api.json`. Then regenerate both clients: `pnpm run generate:api-client` (web), `pnpm run generate:cli-api-client` (CLI).
- Dev fixture pages (no backend or device; not in the nav): `/dev/transfer-states` renders every file-transfer modal and dropzone state, including `device-busy`, `draining` and `aborted` (source `libs/features/file-transfer/src/lib/dev-transfer-fixtures/`); `/dev/index-states` opens the real indexing dialog in every state (source `libs/app/shell/src/lib/dev-index-fixtures/`); `/dev/dj-poc`.
- CI: `pr-backend-checks`, `pr-frontend-checks`, `pr-browser-tests`, `pr-cli-checks`, `pr-site-checks` in `.github/workflows/`.

## Workflow

- **API change**: endpoint or models → Core if logic changes → `dotnet build` the API (spec) → regenerate both clients → update Angular services and state.
- **Frontend change**: work inside the right library boundary → domain contract → signal store → feature components → `pnpm nx lint` and `pnpm run format`.

## Testing

| Layer          | Approach                                         | Mock boundary           |
| -------------- | ------------------------------------------------ | ----------------------- |
| Domain         | Don't test contracts; use them as mocks          | n/a                     |
| Infrastructure | Unit test; integration specs use MSW             | `*ApiService`           |
| Application    | Behavioral test with real stores/services        | Infrastructure          |
| Features       | Unit test                                        | Application layer       |
| UI             | Unit test presentational logic                   | Minimal                 |

- Colocate `*.spec.ts`. MSW only in `*.integration.spec.ts`. E2E: Cypress under `apps/teensyrom-ui-e2e/src`; CI runs the suite on every pull request that can affect the web app, on a production build with no engine.
- No test needs a TeensyROM. Connection changes are proven on a bench by hand, with the probe scripts in the `device-transport-probe` skill.

## Documentation

- Mermaid for diagrams in planning docs (ASCII only in chat). Dark init: `%%{init: {'theme': 'dark', 'primaryColor': '#5a2c6b', 'primaryBorderColor': '#7d3fa3', 'primaryTextColor': '#fff', 'secondaryColor': '#0066cc', 'secondaryBorderColor': '#0052a3', 'tertiaryColor': '#2d7a3e', 'tertiaryBorderColor': '#1f5a2e', 'lineColor': '#b3b3b3', 'tertiaryTextColor': '#fff'}}%%`
- Palette: dark purple `#5a2c6b` (primary/white text), medium purple `#7d3fa3` (emphasis/white), dark blue `#0066cc` (flows/white), dark green `#2d7a3e` (success/white), tan `#d4a574` (storage/black text), dark red `#cc3333` (errors/white), light gray stroke `#b3b3b3` (edges). Always pair a fill with an explicit `color:`, e.g. `style NODE fill:#0066cc,color:#fff,stroke:#0052a3,stroke-width:2px`.

## Commits and PRs

- Conventional Commits (`feat`, `fix`, `refactor`, `docs`, `chore`; optional scope, e.g. `feat(player): ...`).
- PRs: intent, linked issues, UI screenshots when relevant, breaking-change notes. Run the frontend check and the device-free API tests from Commands; keep module-boundary linting green.
- **Never** write `Co-Authored-By` or any other agent-harness attribution trailer on a commit or PR description.
- On multi-step tasks keep a TODO list. Keep secrets out of the repo.

<!-- nx configuration start-->
<!-- Leave the start & end comments to automatically receive updates. -->

# General Guidelines for working with Nx

- When running tasks (for example build, lint, test, e2e, etc.), always prefer running the task through `nx` (i.e. `nx run`, `nx run-many`, `nx affected`) instead of using the underlying tooling directly
- You have access to the Nx MCP server and its tools, use them to help the user
- When answering questions about the repository, use the `nx_workspace` tool first to gain an understanding of the workspace architecture where applicable.
- When working in individual projects, use the `nx_project_details` mcp tool to analyze and understand the specific project structure and dependencies
- For questions around nx configuration, best practices or if you're unsure, use the `nx_docs` tool to get relevant, up-to-date docs. Always use this instead of assuming things about nx configuration
- If the user needs help with an Nx configuration or project graph error, use the `nx_workspace` tool to get any errors


<!-- nx configuration end-->
