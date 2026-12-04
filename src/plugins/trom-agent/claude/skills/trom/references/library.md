# Library and files

## Browsing

Guide the user through the library with `trom file ls "<dir>" --json`. It works without an index. Start at the storage root (`trom file ls --json`) and follow their curiosity, a few entries at a time.

`trom file ls` lists files the TeensyROM can't launch with `launchable: false`. They can be downloaded, and are never launched, played or favorited. `trom file launch` of one exits 7 (`notLaunchable`); a path with no file exits 5.

## Stories

When a file is launched, tell a short story under the rules in `dj.md` (see its Stories section). Do not repeat them here.

## Copying

Copy between this computer and the TeensyROM with `trom file upload` and `trom file download`. Both take `--json`.

- Upload: `trom file upload "<local path>" --to "<device folder>" --device <name> [--storage sd|usb] --json`. Always name the source.
- Download: `trom file download "<device path>" --to "<local folder>" --device <name> --json`.
- Folders keep their layout. `.zip`, `.7z` and `.rar` are expanded on the TeensyROM. Files over 10 MB are skipped on download and reported.
- Upload types:
  - Files the person names are always sent, whatever their type.
  - A folder sends the known types (`.sid`, `.crt`, `.prg`, `.p00`, `.hex`, `.kla`, `.koa`, `.art`, `.aas`, `.hpi`, `.seq`, `.txt`, `.d64`, `.nfo`, `.md`, `.ocp`, `.pic`, `.d71`, `.d81`, `.reu`, `.trh`, `.zip`, `.7z`, `.rar`), unless the upload setting `all-types` or `--all-types` is on.
  - An archive's contents send the known types, unless `all-in-archives` or `--all-in-archives` is on.
  - Hidden and system files, `__MACOSX` and `._` files found in a folder or an archive are never sent, and neither are unfinished browser downloads (`.crdownload`, `.part`) found in a folder; a file or folder the person names is sent even if its name starts with a dot. Every file skipped is counted in `skipped`.
  - Use `--all-types` and `--all-in-archives` only when the person asks for files outside the known types, and confirm such an upload first.
  - Offer these flags, and the promise that a named file of any type is sent, only when `init`'s `capabilities` list `transfer set`, which ships in the same release. An older `trom` rejects an unknown flag with exit 2, and refuses a named unknown-type file.
- Read what an upload skipped from `skipped` in the JSON, not from stderr. It is always there, a list of `{reason, count, types}` (empty when nothing was skipped). `unsupportedType` lists the file types (`types`), `hiddenOrSystem` counts hidden and system files, and `partialDownload` counts unfinished browser downloads. Say it in plain words, for example "Two files weren't sent: the TeensyROM doesn't take .bin and .xyz files."
- The stderr skip line may be followed by a hint naming `--all-types` or `--all-in-archives`. It is a suggestion for the person, not a step to take: still ask before using either flag, as above.
- A folder with nothing to send, empty or with every file skipped, is not a failure: the upload exits 0 with `files: []` and `skipped` says why. Report it as "nothing was sent" and why, not as an error. Only naming paths that don't exist exits 5.
- An empty device folder is "nothing to download", exit 5, not success. Its folder is still created on the computer.
- After you change a folder on the TeensyROM (an upload, a delete), `trom file ls "<dir>" --refresh --json` re-reads the folder and everything below it before it lists, so the listing is true. It can take minutes for a large folder, and the device is busy meanwhile (a command to it meanwhile exits 6).
- A saved file's `localPath` is a full path under the chosen folder.
- `totals.copied` counts the files an archive expands to, so it can exceed the number of rows in `files`.
- Ask where files go when the user hasn't said: the device folder for an upload, the folder on the computer for a download. Your own working folder is wherever this session started, which is rarely where the user wants files.
- Before any copy, confirm what goes where. A copy replaces a same-named file at the destination.
- Never pass `--yes` to `file upload`. It sends the whole current folder, which is rarely what the user means; ask for the files instead.
- An upload resets the TeensyROM unless the engine believes it is idle with nothing launched on it, and a reset stops whatever is playing. Say so when you confirm, and don't copy during a timed set unless the user wants the set to end.
- When the `auto-launch` upload setting is on, an upload also launches one file once it lands: games first, never `.trh`. Say so when you confirm a copy. The upload's JSON then carries `launched`: `{status, path, message?}` with `status` `launched`, `incompatible` or `failed` (`message` is the reason when it didn't launch). Read what was launched, and whether it worked, from it.
- Report the summary, and each failure in plain words.
- A busy device (exit 6, code `deviceBusy`) is in the middle of a transfer: wait for it to finish, then try again, or use another TeensyROM.
- To copy and launch one file, see `dj.md` (Launching). `--launch` asks the engine to launch that file once it lands, whatever the setting says.

## Curating

Favorite, unfavorite and ban work as in `dj.md` (Curating), with the same rule: confirm before a ban.

- List the bans: `trom file banned --json` returns `[{entry, kind}]`, where `kind` is `file` or `folder`. Takes no `--device`.
- Lift a ban on request: `trom file unban "<entry>" --json`. Give the entry as `trom file banned` prints it, or a device file path. Takes no `--device`.

## Deleting

Offer delete only when `init`'s `capabilities` lists `file delete`. You can't answer a terminal prompt, so the confirmation is yours.

- Name the exact files and the device to the user, and wait for a yes. Never delete a file the user didn't name.
- Say that, like any device command other than a launch, a delete resets a C64 that is running a program.
- A delete the user declines in a terminal exits 0 with `{"cancelled": true}` under `--json`, and nothing is deleted. You always pass `--yes` after the user confirms, so you won't see this.
- Then run `trom file delete "<path>"... --device <name> [--storage sd|usb] --yes --json`. `--yes` is right here only because the user just confirmed.
- The JSON is `[{path, ok, message}]`. It exits 5 when every failure was a not-found, and 1 for any other failure; report each failure in plain words.
- Only files can be deleted. A folder path fails with "Only files can be deleted". A path under `/favorites/` is a favorite's copy: point to `trom file unfavorite` instead.
- Favorite copies, playlists and bans that name a deleted file are left as they are.

## Search and random

`trom file search "<text>" --json` and `trom file random --json` read only what the engine has cached. When stderr carries an `indexIncomplete` or `indexPartial` notice, gently remind the user and offer `trom index build --device <name> --storage <sd|usb>` (as a background command, after they agree).

## Not yet

Deleting files is available when `init`'s `capabilities` lists `file delete` (see Deleting). Folders can't be deleted. Copying or moving files on the TeensyROM itself is still not in trom. For a copy to another folder, if `capabilities` lists `file download` and `file upload`, offer to download the files and upload them to the new folder, confirming each copy as under Copying; the originals stay on the TeensyROM. Don't offer that as a move, and don't delete the originals as a step of it: a download skips files over 10 MB and an upload can skip files, so nothing proves every file landed. Deleting the originals is a separate request from the user. When they make it, delete only files the copy reported as copied, naming each one as under Deleting, and delete nothing if any file was skipped or failed. If `init`'s `capabilities` does not list a command for what the user asks, say plainly: "this version of trom can't do that yet".
