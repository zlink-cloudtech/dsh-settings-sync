# Settings sync

Keeps one DSH profile's configuration in a git repository, so several machines can upload and download it instead of losing it when you switch device.

## What it syncs

Only the files that describe a profile's configuration:

| File | Why it is safe to sync |
| --- | --- |
| `package.json` | Bundle selection and plugin versions. |
| `cordis.patch.yml` | The profile's own patch layer: model providers, plugin settings, inserted rows. |
| `pnpm-lock.yaml` | Pinned dependency versions. It is never merged line by line; `pnpm install` re-derives it. |
| `pnpm-workspace.yaml` | Install policy such as `allowBuilds` for native dependencies. |

The list is a positive allowlist, not a filter over everything else. A file that DSH adds in a future release is not picked up by accident.

## What it never syncs

- `node_modules` and every installed package: each device installs them from `package.json`.
- Credentials: `$DSH_HOME/.credentials.yaml`, `$DSH_HOME/.env`, MCP OAuth grants. Sign in again on the new device.
- Session logs, logs, task board, projection caches, and the plugin manager's own state.
- The machine-local layer `$DSH_HOME/cordis.patch.yml`, which typically carries absolute paths written by other tools.

An upload is also refused when the staged content looks like a credential (a literal API key, a bearer token, a private key block), so a careless edit cannot publish one.

## Direction semantics

**Upload** writes this device's edited files into the repository. A file this device never touched keeps whatever the remote merged in, so an older copy cannot silently revert another device's change. When both sides changed the same file, the plugin reconciles the local edit against the merged result using the previous upload as the common ancestor.

An upload into a repository that carries no branch yet is a normal first upload, not an error: the button creates the branch and writes the snapshot into it, and the result says `seeded` so the page can tell the two apart. That covers both shapes of an empty repository — one created with no commit at all, and one whose commits live on a different branch than the configured one. Whether the branch exists is asked of the remote (`git ls-remote --heads`) rather than guessed from a fetch failure, because every transport words that failure differently (`couldn't find remote ref`, `Remote branch … not found`, a provider-specific 404); the classification is therefore the same over SSH, HTTPS, and a self-hosted server. A repository that answered but cannot be reached for another reason — bad URL, missing credentials, offline — fails the upload with that reason instead of being mistaken for an empty one.

An unrelated repository is never overwritten. When the remote has commits that share no history with this device, a push is rejected by git; the page then reports the rejection and notes that the repository carries no configuration snapshot, and leaves its history alone. Seeding is only for repositories where nothing is there to lose.

**Download** makes the profile mirror the snapshot. All four synced files are copied to `$DSH_HOME/settings-sync/backups/<timestamp>/` and read back first, and only a verified backup lets the write phase start. Then each synced file follows the snapshot: a file it carries is written, a file it does not carry is **removed**, so rows from two different configurations can never mix. Only files in the allowlist are written or removed — `node_modules`, credentials, sessions and everything else are untouched. A download that would overwrite or remove edits this device made since its last sync is refused until you confirm.

A download refuses outright when the repository holds no configuration snapshot yet, so applying an empty or unrelated repository still cannot clear a profile. The refusal is `blocked: no-snapshot`, and `emptyRemote: true` distinguishes "the repository is empty, upload from one device to seed it" from "the repository has content, but it is not a DSH configuration". On a repository that is still empty, the page therefore reads every local file as *waiting to be uploaded* rather than as a pending deletion.

Drift protection is about edits a person made: `cordis.patch.yml`, `package.json` and the workspace file. The lockfile is exempt because every install rewrites it — its local bytes are an artifact of the last run, the merge rule already takes one side, and the backup keeps the old bytes.

A first download onto a device that has never synced this repository needs its own confirmation, because no drift anchor exists yet. The engine treats the local profile as "configured" when `cordis.patch.yml` holds at least one patch row, or `package.json` carries a dependency or bundle the snapshot does not — a freshly bootstrapped profile has neither, so a clean device adopts a repository without a prompt. The refusal is `blocked: confirm` with `reason: first-apply`, and it carries `willWrite`, `willDelete` and `ownConfig` so the page can show exactly what would change. Only an explicit `confirm: true` (`force: true` still works) proceeds, and the backup point from the previous section is taken before the first byte changes.

**Rollback** restores the newest backup point: overwritten files get their recorded bytes back, files the download created are removed again, files the download deleted reappear, and the profile install runs when package files move. Points are a stack (the newest five), and a point is consumed by the rollback that uses it — a second rollback reaches the download before it, or reports `nothing-to-roll-back`.

## How conflicts are handled

- `cordis.patch.yml` is merged row by row, keyed by each row's `id`, which is exactly how the Loader addresses rows. Two devices editing different rows merge cleanly; the same row edited on both sides keeps the local version and is reported as a conflict.
- `package.json` is merged structurally: dependency maps union, the bundle list keeps local order with remote-only bundles appended, and a version that both sides moved is reported.
- The lockfile is taken from one side and regenerated by the install that follows an apply.
- Any other file kind reports a conflict instead of guessing.

Conflicts never use `<<<<<<<` markers: the plugin picks a side, reports it on the page, and leaves the other version in git history.

## After a download

`package.json` and the lockfile changes take effect only through the profile's package manager, so an apply that *writes* one of them runs the same install the Plugin Manager runs. A removal never triggers an install: the installer would recreate the very file the mirror just removed. Bundle selection and patch rows are composed when the Host starts, so **restart the Host** (`dsh <profile>` again, or the desktop app) to load the downloaded configuration. The page states this after every apply.

## After a rollback

Rollback writes the recorded bytes back, removes the files the download created, restores the ones it deleted, and runs the install when package files moved. The profile is then byte-identical to what the download found, so the Host needs the same restart an apply needs. Rollback never refreshes the sync anchors: the restored files no longer match the repository, and the next download should say so instead of silently overwriting the rollback.

## Settings page

**Settings → Settings sync** holds the remote URL, branch, the automatic-upload switch, the startup check switch, and the debounce quiet period, plus the buttons:

- **Check** — fetches the remote and lists files that would change, without writing anything.
- **Upload** — commits this device's state and pushes it.
- **Download and apply** — merges, applies, backs up, and installs. It is disabled until a remote URL is configured.
- **Apply anyway** — appears only when the download would overwrite unsynced local edits.

The page also shows the repository worktree path (`$DSH_HOME/settings-sync/repo`), the branch head, how many commits this device is ahead of or behind, and the findings of a refused upload.

## Configuration

The repository URL normally comes from the Settings page and is stored in `$DSH_HOME/settings-sync/state.json`. A patch row may seed it for an unattended first launch:

```yaml
- id: settings-sync
  config:
    repoUrl: git@github.com:me/dsh-config.git
    branch: main
    autoPush: false
    autoPull: true
    debounceMs: 5000
```

Seeding only applies while no remote is configured yet, so a later change on the Settings page is never overwritten by the patch.

## Requirements and limits

- DSH 0.2.3 or newer is required (`engines.dsh`). From that release a named WebServer route is admitted only for an authenticated peer unless it declares otherwise, and `/settings-sync/api` declares `auth: 'required'`.
- `git` must be on `PATH`, with credentials already working for the remote (SSH agent, credential helper, or a token in the keychain). The plugin never prompts for credentials and never stores them.
- The remote may be a brand new empty repository: the first upload creates the configured branch and writes the snapshot into it, so no "initialize with a README" step is needed.
- The repository worktree is a normal git checkout under `$DSH_HOME/settings-sync/repo`; it can be inspected with ordinary git commands.
- Sessions are deliberately out of scope. A session log is an append-only binary artifact bound to an absolute working directory, so it cannot be merged across devices; `/export` remains the way to carry one over.
- The engine is plain Node with no DSH imports (`lib/engine.js`, `lib/merge.js`, `lib/secrets.js`, `lib/git.js`), so the same code can be driven from a shell script on a machine whose profile cannot start.
