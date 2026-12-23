# Contributing

TeensyROM Suite is mostly a one-person project, and ideas and testing help are welcome. Come and talk on the [TeensyROM Discord](https://discord.com/invite/ubSAb74S5U) before you start on something big.

This page builds the suite from source. If you only want to use it, [get started](getting-started.md) with a release instead.

## What you need

- git
- .NET 11 SDK, a released version (not a preview; `global.json` refuses previews). It includes the .NET 11 runtime that Trom API and `trom` built from source run on. Release packages bundle the .NET 11 runtime.
- Node 24, the version in `.nvmrc`
- pnpm 12, the version `src/package.json` declares
- PowerShell 7 (`pwsh`) on every OS, Windows included. Windows PowerShell 5.1 is not `pwsh`. The frontend build runs a PowerShell script.

## Build from source

1. Clone `https://github.com/MetalHexx/TeensyROM-Suite` and `https://github.com/MetalHexx/SIDablist` as **siblings** in the same folder. The suite finds SIDablist at `../../SIDablist` from its `src` folder.
2. Build SIDablist first. In `SIDablist`, run `pnpm install`, then `pnpm -r run build`.
3. In `TeensyROM-Suite/src`, run `pnpm install`.
4. Build the frontend into Trom API. Create the folder `apps/api/src/TeensyRom.Api/wwwroot` if it does not exist (it is git-ignored, so a fresh clone lacks it, and the build script fails without it), then run `pnpm run build:frontend` from `src`. Without this step Trom API starts but serves no Trom UI.
5. Build `trom`, the Trom Terminal client, from `src`: `dotnet build apps/cli/TeensyRom.Cli.sln -c Release`.
6. Put it on your PATH by running the built `trom` once with `path add`. Open a new terminal afterwards.
7. Run `trom ui`. It builds Trom API from the same checkout on first use, starts it, and opens Trom UI at [http://localhost:10213](http://localhost:10213).

The installs and builds can take a few minutes, especially the first `trom ui`.
To update a source build, `git pull` in both repos and repeat the build steps.

## Run the desktop app (experimental)

The desktop app is an experimental window around Trom UI. It starts its own copy of Trom API, which doesn't listen on port `10213` and keeps its own data folder instead of the shared data home. It builds from the same checkout, after steps 1 to 3 above. From `src`:

- `pnpm desktop:start` builds Trom UI and a self-contained Trom API for your platform, then opens the app. It builds the UI itself, so step 4 is not needed. Stop Trom API first with `trom api stop`: the build replaces its files, and both look for your cart.
- `pnpm desktop:package` makes an installer for your platform, and `pnpm desktop:package:dir` makes an unpacked copy for a quick check. Run them on the operating system and processor type you are packaging for.

## Working on the code

[`src/AGENTS.md`](../src/AGENTS.md) is the guide to the repository: the project layout, the architecture rules, the build, test and lint commands, and the conventions the code follows. Read it before you change anything.
