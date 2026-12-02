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

## Plugin data

Plugins keep their own settings under the Harness home — a file such as `dsh-ssh.json`, a storage document such as `storages/workspace.json`, or a directory of them. The Harness publishes no registry of those paths (a storage domain is opened by name, and a plugin that writes its own file chooses the name), so the plugin keeps a list you control instead of guessing.

- The list lives in the plugin's own configuration (`dataPaths`), one home-relative path per row. A row may name a file or a directory.
- A first install seeds one row: `storages/workspace.json`. Every other known path is offered in a reference list and stays off until you add it.
- **Browse…** opens a picker rooted at `$DSH_HOME`: enter a directory, click a file to choose it, or use **Select this folder** for the directory itself. Paths cannot climb above the home, so the stored form stays valid on a machine with a different home directory.
- Adding a path that usually holds credentials (`.credentials.yaml`, `.env`, private keys), a very large directory (`sessions/`, `logs/`, `attachments/`), rebuilt data (projection caches, the context cache), or MCP connector settings shows a warning first. The warning explains the consequence and the path is still added once you confirm: the decision is yours.
- Data paths are collected on a manual **Upload** only. They change far more often than the four configuration files, and some of them contain free text, so they are not part of the debounced automatic upload.

Repository layout: a data path is stored under `profiles/<profile>/data/<path>`, mirroring the home. The manifest records `kind`, digest, byte size and, for a directory, the file and empty-directory counts.

## What it never syncs on its own

- `node_modules` and every installed package: each device installs them from `package.json`.
- Credentials: `$DSH_HOME/.credentials.yaml`, `$DSH_HOME/.env`, MCP OAuth grants. They are not in the default list, and adding them takes an explicit confirmation — but the decision is yours.
- Session logs, logs, the task board, projection caches, and the plugin manager's own state. Only the task board is offered in the reference list; the connector store and the caches are not.
- The machine-local layer `$DSH_HOME/cordis.patch.yml`, which typically carries absolute paths written by other tools.

An upload is refused when the staged content looks like a credential (a literal API key, a bearer token, a private key block), whether it sits in a configuration file or in a data path, so a careless edit cannot publish one.

## Direction semantics

**Upload** writes this device's edited files into the repository. A file this device never touched keeps whatever the remote merged in, so an older copy cannot silently revert another device's change. When both sides changed the same file, the plugin reconciles the local edit against the merged result using the previous upload as the common ancestor.

An upload into a repository that carries no branch yet is a normal first upload, not an error: the button creates the branch and writes the snapshot into it, and the result says `seeded` so the page can tell the two apart. That covers both shapes of an empty repository — one created with no commit at all, and one whose commits live on a different branch than the configured one. Whether the branch exists is asked of the remote (`git ls-remote --heads`) rather than guessed from a fetch failure, because every transport words that failure differently (`couldn't find remote ref`, `Remote branch … not found`, a provider-specific 404); the classification is therefore the same over SSH, HTTPS, and a self-hosted server. A repository that answered but cannot be reached for another reason — bad URL, missing credentials, offline — fails the upload with that reason instead of being mistaken for an empty one.

An unrelated repository is never overwritten. When the remote has commits that share no history with this device, a push is rejected by git; the page then reports the rejection and notes that the repository carries no configuration snapshot, and leaves its history alone. Seeding is only for repositories where nothing is there to lose.

**Download** makes the profile mirror the snapshot. All four synced files are copied to `$DSH_HOME/settings-sync/backups/<timestamp>/` and read back first, and only a verified backup lets the write phase start. Then each synced file follows the snapshot: a file it carries is written, a file it does not carry is **removed**, so rows from two different configurations can never mix. Only files in the allowlist are written or removed — `node_modules`, credentials, sessions and everything else are untouched. A download that would overwrite or remove edits this device made since its last sync is refused until you confirm.

Data paths follow the snapshot of the repository, not this device's list: a laptop that never configured a path still receives it, which is what makes "install the plugin, then download" work. A path the snapshot carries is written, and a directory is mirrored — files the snapshot does not carry are removed **inside that directory** so its content matches. A path the snapshot does not carry at all is left exactly as it is: an absent entry usually means the uploading device never picked it, and deleting local data the snapshot never described would destroy work. Every restored file is written through a temporary file, ends up `0600`, and a directory is `0700`.

Data paths are never merged line by line — their format belongs to the plugin that wrote them. When both sides changed one, the download asks first and then replaces it wholesale. The manifest's recorded format version (a top-level `version` field, or `unit.version` in a storage document) is shown in that confirmation, but it never blocks the write: this plugin cannot know which versions a plugin accepts.

A download refuses outright when the repository holds no configuration snapshot yet, so applying an empty or unrelated repository still cannot clear a profile. The refusal is `blocked: no-snapshot`, and `emptyRemote: true` distinguishes "the repository is empty, upload from one device to seed it" from "the repository has content, but it is not a DSH configuration". On a repository that is still empty, the page therefore reads every local file as *waiting to be uploaded* rather than as a pending deletion.

Drift protection is about edits a person made: `cordis.patch.yml`, `package.json` and the workspace file. The lockfile is exempt because every install rewrites it — its local bytes are an artifact of the last run, the merge rule already takes one side, and the backup keeps the old bytes.

A first download onto a device that has never synced this repository needs its own confirmation, because no drift anchor exists yet. The engine treats the local profile as "configured" when `cordis.patch.yml` holds at least one patch row, or `package.json` carries a dependency or bundle the snapshot does not — a freshly bootstrapped profile has neither, so a clean device adopts a repository without a prompt. The refusal is `blocked: confirm` with `reason: first-apply`, and it carries `willWrite`, `willDelete` and `ownConfig` so the page can show exactly what would change. Only an explicit `confirm: true` (`force: true` still works) proceeds, and the backup point from the previous section is taken before the first byte changes.

**Rollback** restores the newest backup point: overwritten files get their recorded bytes back, files the download created are removed again, files the download deleted reappear, and the profile install runs when package files move. A data path is backed up only when the download is about to replace it, and a directory is restored the same mirrored way. Points are a stack (the newest five), and a point is consumed by the rollback that uses it — a second rollback reaches the download before it, or reports `nothing-to-roll-back`.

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

## Version history

Every upload and merge is a commit in the sync worktree, so the repository already is the history of this profile's configuration. The page lists the newest 20 versions — when it was made, its short hash, its subject, and the synced files it changed — and any of them can be written back to this device.

- A version is restorable only when it is part of the configured branch's history. A commit that exists only on another branch is refused with `blocked: not-in-history`; a hash the repository does not know is `blocked: unknown-version`; a commit whose tree carries no snapshot is `blocked: no-snapshot`. A refusal never touches the profile.
- The version is read through a temporary detached worktree at that commit, so neither the branch tip nor the sync worktree moves. A later upload therefore still records this device's current state instead of rewriting history.
- Mirroring follows a download: a configuration file the version carries is written, a file it does not carry is removed, and a data path follows that version's manifest. A data path the version never described is left alone. A restore does not add the version's data paths to this device's list: the list stays the set chosen under **Plugin data**, and only listed paths are uploaded again.
- The current profile is backed up first — a normal rollback point — so **Roll back** returns to the configuration that preceded the restore.
- A restore that would change anything asks first (`blocked: confirm`, `reason: restore`) and reports the unsynced local edits it would replace (`drift`) in the same answer. It never refreshes the sync anchors: the profile no longer matches the branch tip, so the next download reports the difference instead of silently overwriting the restored state.
- Moving package files runs the profile install, and the Host restart a download needs applies to a restore as well.

Versions another device pushed appear in the list after this device fetches them (`Check`, or a download).

## Settings page

**Settings → Settings sync** holds the remote URL, branch, the automatic-upload switch, the startup check switch, and the debounce quiet period, plus the buttons:

- **Check** — fetches the remote and lists files that would change, without writing anything.
- **Upload** — commits this device's state and pushes it.
- **Download and apply** — merges, applies, backs up, and installs. It is disabled until a remote URL is configured.
- **Apply anyway** — appears only when the download would overwrite unsynced local edits.
- **Version history** — lists the newest 20 versions; **Restore** on a row previews what would change, then writes that version.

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

- `git` must be on `PATH`, with credentials already working for the remote (SSH agent, credential helper, or a token in the keychain). The plugin never prompts for credentials and never stores them.
- The remote may be a brand new empty repository: the first upload creates the configured branch and writes the snapshot into it, so no "initialize with a README" step is needed.
- The repository worktree is a normal git checkout under `$DSH_HOME/settings-sync/repo`; it can be inspected with ordinary git commands.
- Sessions are deliberately out of scope. A session log is an append-only binary artifact bound to an absolute working directory, so it cannot be merged across devices; `/export` remains the way to carry one over.
- The engine is plain Node with no DSH imports (`lib/engine.js`, `lib/merge.js`, `lib/secrets.js`, `lib/git.js`), so the same code can be driven from a shell script on a machine whose profile cannot start.
