# dsh-settings-sync

A DeepSeek Harness plugin that keeps one profile's configuration in a git repository or a WebDAV collection, so several machines can upload and download it instead of losing it on a device switch.

中文版：[README-zh.md](README-zh.md)

![The Settings sync page: the environment selector with its help button and its create button, the sync backend selector with its connection fields, the automatic-upload switches and the upload interval, the plugin data list, the sync status and the version history](docs/screenshots/settings-sync-en.png)

## What it syncs

Only the files that describe a profile's configuration:

| File | Why it is safe to sync |
| --- | --- |
| `package.json` | Bundle selection and plugin versions. |
| `cordis.patch.yml` | The profile's own patch layer: model providers, plugin settings, inserted rows. |
| `pnpm-lock.yaml` | Pinned dependency versions. It is never merged line by line; `pnpm install` re-derives it. |
| `pnpm-workspace.yaml` | Install policy such as `allowBuilds` for native dependencies. |

The list is a positive allowlist, not a filter over everything else: a file DSH adds in a future release is not picked up by accident. Plugin sources stay out, and `node_modules` is reinstalled from `package.json` on every machine.

## What it never syncs on its own

- `node_modules` and every installed package: each device installs them from `package.json`.
- Credentials: `$DSH_HOME/.credentials.yaml`, `$DSH_HOME/.env`, MCP OAuth grants. They are not in the default plugin-data list, and adding them takes an explicit confirmation — the decision is yours. The WebDAV user name and password are stored on this device only (`state.json`, mode `0600`) and are never part of a snapshot; see [README.md §Sync backends](#sync-backends).
- Session logs, the task board, projection caches, and the plugin manager's own state. The plugin-data recommended list offers the task board and the current profile's Plugin Market state file when their plugins are installed; adding either is up to you.
- The machine-local layer `$DSH_HOME/cordis.patch.yml`, which typically carries absolute paths written by other tools.

An upload is refused when the staged content looks like a credential (a literal API key, a bearer token, a private key block), whether it sits in a configuration file or in a plugin data path, so a careless edit cannot publish one.

## Install

Prerequisites: DSH 0.2.3 or newer (from that release a named WebServer route is admitted only for an authenticated peer), `git` is on `PATH`, and the Plugin Manager can use `pnpm` (the launcher's own copy when it ships one, otherwise the one on `PATH`).

The plugin is published on npm as `@zlink-cloudtech/dsh-settings-sync`. Pick one install path:

- **Web**: **Plugins** → **Add plugin**, enter `@zlink-cloudtech/dsh-settings-sync` (pin a version as `@zlink-cloudtech/dsh-settings-sync@<version>`), then **Enable now**.
- **Session**: ask an agent to call `plugin_manager` with `install_bundle` and the same package name.
- **Command line**: `dsh plugin --profile web add @zlink-cloudtech/dsh-settings-sync`.

When working on this repository itself, install the absolute path of the checkout (or `link:/absolute/path/to/dsh-settings-sync`) so the local files take effect; write `@zlink-cloudtech/dsh-settings-sync@latest` to upgrade an installed copy.

Restart DSH when the installer says `restart-required`: without HMR, the Host half and the settings page load on the next start. **Settings → Settings sync** then appears.

Installing writes only the profile's dependency entry and `dsh.profile.bundles`; it never touches the synced files. Uninstall it from the **Plugins** page.

## Use

1. Open **Settings → Settings sync**, choose the **Sync backend** — **Git repository** is the default — and fill in what it needs: the remote URL (for example `git@github.com:me/dsh-config.git`) for a repository, or a base address, a user name and a password for WebDAV (see [README.md §Sync backends](#sync-backends)). Save, and the profile starts in the **default** environment, whose branch is the one this device already used (`main` on a new install); on a WebDAV server that branch is the name of the environment's subdirectory.
2. To keep two configurations apart — work and home, for example — create an environment on the same card: give it a name, and optionally the branch it should own (leave the branch empty to derive one). See [README.md §Environments](#environments).
3. On device A press **Upload to …**: this device's configuration is committed to the current environment and published to its remote. On the git backend an empty repository works too — the first upload creates that environment's branch and writes the snapshot; on WebDAV the first upload creates the environment's subdirectory and fills it.
4. On device B install the plugin, add the environment (on a fresh device press the **+** in **Environments on the remote**, then choose it in **Current environment**), then press **Download and apply**: the current profile is backed up, the snapshot is mirrored onto the device, and the page asks you to restart DSH. **Roll back** returns to the state before the download.
5. Turn on **Auto upload** (a change on this device is uploaded once the interval has passed, in the current environment) and **Check at startup** when the sync should run on its own.

On a device that already carries a configuration of its own, the first download asks before it writes anything:

![The first download on a configured device: the confirmation lists the files it would write and the local patch rows it would replace](docs/screenshots/download-confirm-en.png)

**Upload** also copies the plugin data paths you picked, and it is the only action that does: plugin data changes far more often than the configuration files, and some of it holds free text, so it is not part of the automatic upload.

## Plugin data

**Settings → Settings sync → Plugin data** lists the files and directories that plugins keep under `$DSH_HOME`. A row may name one file or one directory.

1. **Browse…** opens a picker rooted at `$DSH_HOME`: enter a directory, click a file to choose it, or press **Select this folder** to add the directory itself.
2. The list is edited at any time. A first install seeds one row, `storages/workspace.json`; every other known path — including `$DSH_HOME/AGENTS.md`, the global instructions every session loads, and the current profile's Plugin Market state file, which holds your favorites — is offered in the **Recommended list** and stays off until you add it.
3. Adding a path that usually holds credentials (`.credentials.yaml`, `.env`, private keys), a very large directory (`sessions/`, `logs/`, `attachments/`), rebuilt data (projection caches, the context cache), or MCP connector settings shows a warning first. The warning explains the consequence, and the path is added once you confirm: the decision is yours.
4. Data paths are collected on a manual **Upload** only, as described in [Use](#use).

The Plugin Market entry is the whole state file for this profile, `profiles/<profile>/.dsh-market/state.json`: favorites travel to the other device together with the market's other local choices, such as groups, notes and disabled plugins.

The recommended list only names data of plugins this profile has. An entry that belongs to a plugin appears while the profile's `package.json` lists that plugin as a dependency or a bundle, and disappears once it is uninstalled; a path you already added stays in your list either way. The entries DSH writes itself (`storages/workspace.json` and `AGENTS.md`) are always offered.

| Entry | Path | Shown while installed |
| --- | --- | --- |
| Workspace list | `storages/workspace.json` | always |
| Global instructions | `AGENTS.md` | always |
| Remote hosts | `dsh-ssh.json` | `@zlink-cloudtech/dsh-ssh` or `@zlink-cloudtech/dsh-remote` |
| Windows MCP versions | `dsh-windows-mcp.versions.json` | `dsh-windows-mcp` |
| Task board | `task-board/ledger-v2.json` | `@linxin666/dsh-client-ui-task-board` |
| Plugin Market favorites | `profiles/<profile>/.dsh-market/state.json` | `dshmarket` |

The picker starts at the Harness home and opens one folder at a time:

![The plugin-data picker: a breadcrumb, the folders and files of one directory, and Select this folder](docs/screenshots/plugin-data-en.png)

The list lives in the plugin's own configuration (`dataPaths`), one home-relative path per row, so it stays valid on a machine with a different home directory. A path cannot climb above `$DSH_HOME`.

Restoring follows the repository, not this device's list: a laptop that never configured a path still receives it, which is what makes "install the plugin, then download" work. A directory is mirrored — files the snapshot does not carry are removed **inside that directory**. A path the snapshot does not carry at all is left exactly as it is, because an absent entry usually means the uploading device never picked it, and deleting local data nobody uploaded would destroy work. Every restored file is written through a temporary file, ends up `0600`, and a directory is `0700`.

Plugin data is not merged line by line: its format belongs to the plugin that wrote it. When both sides changed one, the download asks first and then replaces it wholesale; the manifest's recorded format version (a top-level `version` field, or `unit.version` in a storage document) is shown in that confirmation, but never blocks the write, because this plugin cannot know which versions a plugin accepts.

In the repository a data path is stored under `profiles/<profile>/data/<path>`, mirroring the home. The manifest records `kind`, digest, byte size and, for a directory, its file and empty-directory counts.

## Environments

One repository can hold several **environments**, and each one is a separate branch: its own snapshots, version history, drift anchors, rollback points, pending changes, plugin-data selection, and automatic-upload timer. On the WebDAV backend an environment is a subdirectory named after that branch instead of a branch in a repository, and everything else about it — history, anchors, joining, renaming — behaves the same. A work laptop and a home machine can share one repository without seeing each other's pending changes.

Environment names are free text (Chinese is fine) and unique on one device. The branch is chosen when the environment is created: leave the field empty and one is derived inside the plugin's reserved `env/` namespace — `公司` becomes `env/e-<short digest>`, `Home Lab` becomes `env/home-lab` — so a display name never has to become a pinyin branch; type one and it is used exactly as written, which is how a channel follows an existing convention or a branch protection rule. The channel configured before environments existed is the **default** environment: its branch is whatever `branch` was (`main`, `master`, or a custom name), and it is selected on upgrade with no migration step and no re-upload.

The page always shows the current environment, and **Upload**, **Check**, and **Download and apply** act only on it. A **?** beside the heading shows the longer explanation while you hover it, or after you click it, so the card itself stays short; clicking the **?** again or clicking anywhere else closes it. Creating and switching live on the same card:

- **Create environment** (beside **Rename environment**) opens a small form with the environment name and an optional branch. The name is what the page and the other devices show; the branch is where the snapshots live and is created by the first upload. Leaving the branch empty derives it from the name (`env/home-lab` for `Home Lab`), so nothing has to be translated by hand; a branch you type is used verbatim, and a name git cannot check out is refused with that name in the message. After it is created the page asks whether to switch to it: **Switch to it** runs the same switch the menu runs (including the question about edits this device has not uploaded yet), and **Stay on the current environment** leaves the current channel selected — the new one is in the menu whenever it is wanted.
- Choosing another environment switches to it. When the current environment has edits that were not uploaded yet, the page asks first: **Upload and switch** uploads them to the current environment, **Switch without uploading** leaves them on this device (nothing is deleted), and **Cancel** stays where you are. Switching never starts an automatic upload, and it resets the automatic-upload countdown.
- **Environments on the remote** lists, by display name, the channels another device already uploaded. After the name, a row whose branch can be compared with this device's copy shows what is still to move: **↑N** versions to upload and **↓N** versions to download (the legend under the list repeats it). A channel this device never fetched counts every remote version as to download; a row with neither arrow is already in step. Each row ends in a state glyph and a delete glyph. The state glyph is **+** (adds the channel to this device without selecting it — pick it in **Current environment** to switch to it), a green check (a channel this device already has), or a crossed circle (a channel whose display name is already used here — the hover title names the local environment that holds it, and renaming that one makes the row joinable). The trash glyph deletes that row's environment: for a channel this device already has, the removal dialog keeps the remote branch unless **Also delete the remote branch** is checked; for a channel that exists only on the remote, the dialog says so and **Remove** stays disabled until **Confirm deleting the remote branch** is checked. **Find environments**, on the same line as **Environments on the remote**, refreshes the list without folding it. A branch counts only when it carries a snapshot of this profile; the name comes from the snapshot manifest.
- **Rename environment** changes only the display name; the branch and its history stay as they are. Removing an environment always asks again, and removing the current one leaves no environment selected: every action is disabled with an explanation until you choose or create one.

Environments are **logical separation, not access control**. On the git backend each one is a branch in the same repository, so anyone who can read the repository, or who holds credentials for any branch, can read every environment's snapshots; on WebDAV each one is a subdirectory under the same base address, so whoever holds the account can read all of them. Use separate repositories or separate base addresses when the configurations must not be readable by the same people.

A branch belongs to only one environment. Creating one refuses a display name already used on this device and a branch that already exists locally, on the remote, or in another environment, and the refusal names the conflicting branch; a branch name git rejects is refused before anything is written. A remote channel keeps the name its snapshot publishes, so joining one that names an environment this device already has is refused too: rename the local environment first, and the row turns joinable the next time the list is read.

Upgrading needs no action: the branch this profile already used becomes the default environment, unchanged and still selected.

## How sync works

Everything below happens inside the **current environment** (`pull` reports it as `environment`, and history and rollback never cross into another one): the branch it names is the only target an action reads or writes — a branch on the git remote, or a subdirectory on the WebDAV server (see [README.md §Sync backends](#sync-backends)).

**Upload** writes this device's edited files into the current environment. A file this device never touched keeps whatever the remote merged in, so an older copy cannot silently revert another device's change. When both sides changed the same file, the plugin reconciles the local edit against the merged result using the previous upload as the common ancestor.

An upload into a git remote that carries no branch for this environment yet is a normal first upload, not an error: the button creates the branch, writes the snapshot into it, and the result says `seeded`. That covers both shapes of an empty repository — one created with no commit at all, and one whose commits live on another branch. On the git backend, whether the branch exists is asked of the remote (`git ls-remote --heads`) rather than guessed from a fetch failure, because every transport words that failure differently; the classification is the same over SSH, HTTPS, and a self-hosted server. A WebDAV remote with no subdirectory for this environment is the same normal first upload: the subdirectory is created and filled. A remote that answers but cannot be reached for another reason — bad URL, missing credentials, offline — fails the upload with that reason instead of looking empty.

On the git backend an unrelated repository is never overwritten. When the remote has commits that share no history with this device, git rejects the push; the page reports the rejection and notes that the repository carries no configuration snapshot, and leaves the history alone.

**Download** makes the profile mirror the snapshot. The four synced files are copied to `$DSH_HOME/settings-sync/backups/<timestamp>/` and read back first, and only a verified backup lets the write phase start. Each synced file then follows the snapshot: a file it carries is written, a file it does not carry is **removed**, so rows from two configurations can never mix. Only the allowlist is written or removed.

A download that wrote `package.json`, the lockfile or the workspace file also installs the profile's dependencies, because a mirrored dependency list is unusable until something installs it. The install runs through the launcher's own package manager when it ships one, otherwise the `dsh` CLI that owns this installation — handed this profile's `$DSH_HOME`, so the packages land in the profile the download applied to — otherwise the `pnpm` on `PATH`. A failed install leaves the download applied and reports what the installer printed: fix the cause and run `dsh plugin --profile <name> install`, or **Roll back** to the state before the download.

A download refuses outright when the repository holds no configuration snapshot yet, so applying an empty or unrelated repository cannot clear a profile. The refusal is `blocked: no-snapshot`, and `emptyRemote: true` distinguishes "the repository is empty, upload from one device to seed it" from "the repository has content, but it is not a DSH configuration".

Drift protection is about edits a person made: `cordis.patch.yml`, `package.json` and the workspace file. The lockfile is exempt because every install rewrites it. A download that would overwrite or remove edits this device made since its last sync is refused until you confirm.

A first download onto a device that has never synced this repository needs its own confirmation, because no drift anchor exists yet. The profile counts as "configured" when `cordis.patch.yml` holds at least one patch row, or `package.json` carries a dependency or bundle the snapshot does not; a freshly bootstrapped profile has neither, so a clean device adopts a repository without a prompt. The refusal is `blocked: confirm` with `reason: first-apply`, and it carries `willWrite`, `willDelete` and `ownConfig` so the page can show exactly what would change. Only an explicit `confirm: true` (`force: true` still works) proceeds, and the backup point is taken before the first byte changes.

**Rollback** restores the newest backup point: overwritten files get their recorded bytes back, files the download created are removed again, files it deleted reappear, and the profile install runs when package files moved. A plugin data path is backed up only when the download is about to replace it, and a directory is restored the same mirrored way. Points form a stack (the newest five), and a point is consumed by the rollback that uses it — a second rollback reaches the download before it, or reports `nothing-to-roll-back`. This stack belongs to remote sync; an archive restore has its own (see [README.md §Portable archive](#portable-archive)). Both write the same profile, so each point remembers what its apply left behind: when a file has changed since — the other stack applied something, or you edited it — **Roll back** names the files and waits for **Roll back anyway** instead of silently undoing the later change. The lockfile is left out of that check, because the profile install rewrites it.

### Conflicts

- `cordis.patch.yml` is merged row by row, keyed by each row's `id`, which is exactly how the Loader addresses rows. Two devices editing different rows merge cleanly; the same row edited on both sides keeps the local version and is reported as a conflict.
- `package.json` is merged structurally: dependency maps union, the bundle list keeps local order with remote-only bundles appended, and a version both sides moved is reported.
- The lockfile is taken from one side and regenerated by the install that follows an apply.
- Any other file kind reports a conflict instead of guessing.

Conflicts never use `<<<<<<<` markers: the plugin picks a side, reports it on the page, and leaves the other version in this device's history.

Two repository states cannot be merged row by row, and neither is ever reported as "already up to date":

- **The repository shares no history with this device's snapshot store**, for example after the repository address changed or the remote was recreated. When the remote branch carries a configuration snapshot, a download adopts it as is and the version history then lists the remote's versions. This device's earlier snapshots stay in the store under a local `superseded/<branch>-<hash>` branch. A remote with commits but no configuration snapshot is never adopted.
- **A merge the plugin cannot finish** (for example one side deleted a file the other edited). The download stops with the reason and leaves the store untouched; resolve it, or upload first.

## Sync backends

**Settings → Settings sync → Sync backend** chooses where a snapshot is stored. **Git repository** is the default and needs no attention on upgrade: a configuration written before the choice existed is read as the git backend, with its environment, branch, history and rollback points untouched. **WebDAV** stores the same snapshot in a collection on a WebDAV server, for a machine or a network where a git remote is not available.

The two backends differ only in transport. What a snapshot is stays in the engine — the allowlist, the plugin data paths, the manifest, the drift anchors, the rollback stack and the three-way merge — because this device's snapshot store is a git repository in both cases; the backend decides where that snapshot is kept.

| | Git repository | WebDAV |
| --- | --- | --- |
| What the remote is | one repository, with one branch per environment | one base address, with one subdirectory per environment |
| What it needs | `git` on `PATH`, and credentials the remote already accepts | `git` on `PATH`, a WebDAV server, a user name and a password |
| What the remote keeps | the snapshots as commits: the branch carries its whole history | the current snapshot only: `index.json`, `manifest.json` and `profiles/<profile>/…` |
| Where history comes from | the remote and this device | this device only; a snapshot another device uploaded is not in this device's list |
| Concurrent uploads | git refuses a push that is not a fast-forward, and the plugin reconciles first | the upload compares the `index.json` revision it last read and sends `If-Match` on each file; a difference makes it re-read and merge once, then it reports a write conflict instead of overwriting |
| Atomicity | the remote sees a branch tip, which is always a complete snapshot | file contents first, `index.json` last, so another device always reads a complete snapshot |
| Credentials | not stored by the plugin: the git agent, helper or token provides them | this device's `state.json` only, mode `0600`, never in a snapshot, a manifest, a log line or an error message |

**Switching** the backend never uploads on its own, and it deletes nothing: this device's snapshot store, its versions and its rollback points are the same whichever backend is selected, and the other backend's remote is left as it is. When this device has edits that were not uploaded yet, the page asks first, exactly as an environment switch does.

**WebDAV** takes a base address such as `https://dav.example.com/dsh`, a user name, and a password. Each environment keeps its snapshots in the subdirectory named after its branch, so an environment name and its branch mean exactly what they mean on the git backend. The account is used for HTTP Basic authentication.

1. Choose **WebDAV** in **Sync backend**; the **Remote URL** field becomes **WebDAV address**, **User name** and **Password**.
2. Enter the base address in **WebDAV address**. The first upload creates the environment's subdirectory, and any segment of that path that does not exist yet (the base included): an address that names nothing yet reads as a remote carrying no snapshot for this environment, and the upload creates the path there. Point the address at the path you mean, because a typo becomes a new directory on the server.
3. Enter **User name** and, optionally, **Password**. They are written to `$DSH_HOME/settings-sync/state.json` (mode `0600`), which is neither a synced file nor a plugin data path, and they never appear in a snapshot, a manifest, a log line or an error message. A saved password is never shown again: leave the field empty to keep it, and tick **Clear the saved password** to drop it.
4. Press **Upload to …** on the first device. On the others, **Find environments** lists the subdirectories under the base address that carry a snapshot of this profile, so joining one works exactly as it does for a git environment.
5. The server must support `PUT`, `GET`, `PROPFIND`, `MKCOL` and `DELETE`, and HTTP Basic authentication. HTTPS is recommended; a self-signed certificate is not accepted in this version.

The remote keeps the current snapshot of each environment in the layout below. The environment's branch is the directory name, and everything the plugin writes lives under it:

```
https://dav.example.com/dsh/
  <branch>/
    index.json
    manifest.json
    profiles/<profile>/
```

A branch whose name carries a slash, such as `team/home`, becomes nested directories (`<base>/team/home/`); an environment created from a display name gets a single-segment branch (`env/<slug>`), so it stays one directory.

`index.json` lists the files of the current snapshot with their digests, and it is written last: every file it names has arrived by then, so a device that reads while another one uploads sees either the previous snapshot or the new one, never a mixture. Deletions only touch the paths `index.json` names, so anything else under the subdirectory is left alone — do not keep other files there. An upload that is interrupted can leave files behind; they are not referenced by `index.json` and are left untouched (never deleted), so they are invisible to every device. Snapshots of several profiles stay apart under `profiles/<profile>/`: when the remote's manifest describes another profile, **Check** and **Download and apply** refuse rather than write two profiles into each other.

A failed upload changes nothing on this device: the configuration, the anchors and the pending changes stay as they were, and the next attempt starts from the same state. A download keeps the confirmations it has on the git backend — first apply, drift, plugin compatibility — and still takes its rollback point before the first byte changes.

History works as before on this device: an upload adds a version, a download adds a version that records the snapshot it adopted, and **Roll back** returns to the point before the last download. What WebDAV cannot offer is the remote's own past, because the remote carries the current snapshot only: a version another device uploaded, and this device never synced, is not in its list. Recover it on the device that made it, from that device's history, or from a backup.

The page reports each failure with the reason the server or the transport gave, already stripped of credentials, and a transport problem is never presented as a configuration conflict:

| What happened | What it means | What to do |
| --- | --- | --- |
| The server rejected the account (`401`, `403`) | authentication failure: the user name or the password is wrong, or the server wants another scheme | re-enter the account, and check the server's password policy |
| The address could not be reached: network down, TLS handshake failed, timeout | the transport never got an answer | check the address and the network; `http://` belongs in a trusted network only |
| The server has no such collection or file (`404`) | the address points at a path the server does not have, or a file the snapshot lists has vanished | check the address; when a listed file is gone, upload that environment again from a device |
| The remote carries no snapshot for this environment | nothing has been uploaded yet, which is also what an address naming a path that does not exist reports | upload from a device first; the upload creates the path |
| A method is not allowed (`405`, `501`) | the server does not offer the WebDAV methods this backend needs, or it redirects the request: `PUT`, `DELETE` and `MKCOL` do not follow a redirect, while `GET` and `PROPFIND` do | use a server that supports `PUT`, `GET`, `PROPFIND`, `MKCOL` and `DELETE`, or go back to the git backend |
| Another device wrote after **Check** (`409`, `412`, `423`) | write conflict: the remote changed between the check and the write | the plugin re-read and merged once; run **Check**, then **Upload** again |
| The server refused the body size (`413`, `507`) | the remote is out of space, or its request limit is smaller than the snapshot | free space on the server, or raise its request-size limit |
| The server failed internally (`5xx`) | a server-side error, not a problem with this device's configuration | retry; when it persists, check the server's logs |
| The remote snapshot is damaged: `index.json` is not valid JSON, or a file it lists is missing | the snapshot cannot be read as a whole | upload that environment again from a device |

Limits worth knowing before choosing WebDAV:

- **No remote history.** Only this device's versions appear in the list, as described above.
- **No self-signed certificate.** An `https://` endpoint must present a certificate this device trusts.
- **No ahead/behind.** The page hides that badge for WebDAV, because a collection has no commit graph to compare.
- **`git` stays required.** History, the three-way merge, rollback and restoring a version all run on the local store under `$DSH_HOME/settings-sync/`, so `git` is needed whichever backend is selected.
- **Deleting a remote environment needs a recursive `DELETE`.** A server that refuses to delete a non-empty collection fails that removal with the server's reason instead of leaving a half-deleted directory.
- **`Find environments` reads up to three levels under the base address.** It lists `<base>/<branch>`, `<base>/<group>/<branch>` and `<base>/<group>/<group>/<branch>`; a directory that carries `index.json` is a channel and is not searched further, and a branch nested deeper than those three levels is not discovered here — create the environment with that branch name to use it.
- **The environment subdirectories belong to the plugin.** Keep other files out of the base address.

## Portable archive

**Settings → Settings sync → Portable archive** keeps versions of this device's configuration as `.zip` files in one **archive folder**. It is a version store of its own, next to remote sync and apart from it: exporting, loading, restoring and rolling back an archive never read or write the sync repository, its branch, its drift anchors, its rollback points or its **Version history**, and no remote action reads or writes the archive folder. It covers what a remote does not: moving a profile to a machine with no remote yet, and keeping offline copies before a large change.

The **archive folder** is one per device, whichever environment is selected. It defaults to `$DSH_HOME/settings-sync/archives/`; the folder icon opens a browser of this machine's folders (with **Up one level**, **Home**, **Default folder** and **Show hidden items**), so the folder can be a USB stick or a synced drive two devices share. The setting stays in this device's `state.json` and is never part of a snapshot.

Every archive is named `<profile>_<environment>_<YYYYMMDD-HHmmss>_<device>.zip`, for example `web_Work_20261217-105134_mac-mini-ca3a59.zip`: the environment is its display name (letters of any script, digits and `-`; other characters become `-`), the time is this machine's local time, and a name that exists already gets `-2`, `-3`. The interface does not rename or delete archives; do that in the file manager.

- **Export archive** writes this device's current configuration into the folder: the four configuration files exactly as the profile holds them, and the plugin data paths this environment lists. It is not an upload — there is no merge with the repository, no commit and no push — and it runs the same credential scan, so a credential-shaped value is refused instead of exported. It works with no remote configured, and with a WebDAV address that cannot be reached.
- **Load a zip** picks a `.zip` anywhere on this machine, checks it, and copies it into the folder under the naming rule, built from what the archive records. Nothing is applied. A file already in the folder, or one whose bytes another archive there already has, is not copied again.
- **View version history** lists the folder newest first, five per page, with the same day range and plugin-compatibility filters as the remote list. Each row names the time, the environment and the device. Archives of another profile and files that cannot be read are counted below the list instead of listed.
- **View diff** shows what one archive changed compared with the archive listed before it; the oldest archive reads as all added.
- **Restore** first shows what would change on this device — the file list and the patch against the current configuration, folded — and writes only after you confirm. A plugin conflict needs its own confirmation, as on a remote restore. The profile install runs when package files moved, and the page asks for a restart.
- **Roll back the archive restore** undoes the newest archive restore. It is a separate stack from the **Roll back** button of remote sync (see [README.md §How sync works](#how-sync-works)): an archive restore is never on the remote stack, and a download is never on the archive one.

A file this plugin did not write, one for another profile, a damaged one, one carrying credential-shaped content, or one whose manifest does not match its bytes is refused with a reason, and nothing on this device changes. An archive holds `archive.json` (its format marker), `manifest.json`, and `profiles/<profile>/`.

Limits worth knowing:

- **No encryption or signature.** An archive is as private as the file you copy.
- **No zip64, split archives, or other compression methods.** The writer and reader use store and deflate only.
- **Size caps.** Up to 256 MB per file, 1 GB uncompressed in total, and 512 MB for the archive itself; a larger tree belongs on git or WebDAV.
- **An archive never reaches the remote.** Restoring one changes the profile only; the next **Check** compares that profile with the repository as usual, and an upload sends it only when you press **Upload**.

## Plugin compatibility

A configuration snapshot names plugin versions, and DSH refuses to load a plugin whose requirements reject the running version. The plugin therefore checks what a snapshot installs before applying it:

- A plugin's own `engines.dsh` range decides; without one, every `@deepseek-ai/dsh` or `@deepseek-ai/dsh-*` peer range decides. Prereleases participate in matching. The check uses a built-in range matcher, so the engine keeps no runtime dependency and no DSH import.
- A plugin's `os` and `cpu` fields are checked against this device as well: a Windows-only bundle cannot run on macOS even when its version range matches.
- Every upload records a `compatibility` section (schema 2) in the snapshot manifest for every direct dependency — `dependencies`, `devDependencies` and `optionalDependencies` — because DSH checks each of them after an install, bundle or not: plugin name and version, the specifier, `engines.dsh` or the DSH peer ranges, platform restrictions (`os`, `cpu`, `dsh.bundle.platforms`), the uploading runtime, and whether the installed version matches the lockfile and the dependency range. The plugin rows a bundle's own patch inserts are recorded under their bundle when the Host can resolve them. Only the fields that decide compatibility are recorded.
- A schema 1 record (written before this check covered every direct dependency) is completed for a download or restore: a dependency it omitted is judged from this device's copy at the exact locked version, or else from that version's manifest on the registry this profile is configured with. The registry is read only for an apply that moves package files and its preview; the startup check, status polls and the version lists never ask it.
- A `link:` or `file:` dependency whose target does not exist on this device (for example a Windows path on macOS) is a `source` conflict: it cannot install here, whatever the DSH version.
- The verdict is about the DSH **running on this device**, not the one that uploaded: `ok` when every requirement matches, `conflict` when at least one does not, and `unknown` when it cannot be established.
- `unknown` is deliberate: a version uploaded before these records existed, a snapshot whose plugin is not installed locally at the lockfile-pinned version, or a Host that cannot report its DSH version all stay unknown. It never silently becomes "compatible", and it never blocks an apply.
- A grant in the profile's `compatibility.json` for the exact `plugin@version` on this exact DSH version counts as accepting the version requirement; platform restrictions are not covered by an exemption.

Applying a conflicting snapshot is refused before anything is written when the write would change `package.json` or the lockfile — the files that decide which plugins the next Host loads: `pull`, `restoreVersion` and `restoreArchive` return `blocked: compatibility` with `reason: incompatible-plugins`, the detail rows, and a `repair` offer. The page opens **Repair plugin compatibility** with these choices:

- **Switch DSH to a compatible version** (recommended) when a released DSH accepts every plugin the snapshot names: the page shows the version and, for a web install, the command to run; the desktop app updates itself. A plugin cannot switch the DSH it runs in, so this choice applies nothing.
- Per refused plugin: **replace** it with the nearest release this DSH accepts (same major line first; a selected bundle must stay a bundle), **remove** it from this device's copy — the dependency, its bundle selection and the patch rows that load it; removal is not offered while another row still names it — or, for a pure version mismatch, **exempt** it: DSH's own exact-version risk acceptance, behind a separate risk checkbox and never preselected. Platform and local-source problems cannot be exempted.
- **Apply selected changes** sends `repair: { token, choices }` with `confirm: true`. The Host recomputes the offer and refuses a choice it no longer offers (`blocked: repair-invalid`) or a token computed from another snapshot, local `package.json` or DSH version (`blocked: repair-stale`, with fresh options). Exemptions are granted before the first write; a failed grant stops the apply (`blocked: exemption-failed`).

A repair edits only the copy this device writes: the snapshot in the repository stays as uploaded, the result reports `localOnly: true`, and the edited files are ordinary local changes that reach the remote only through an upload you start or the automatic upload when it is due. **Download anyway** / **Force restore** remains for applying the snapshot unchanged with `acceptCompatibility: true`; that consent bypasses only the compatibility check, and a first-apply or drift confirmation is still required on its own. A version that only changes the patch layer or plugin data still shows the verdict but moves no plugin files.

When the profile install that follows an apply fails — DSH refused a plugin, or the package manager failed — the apply rolls itself back with its own backup point: the result is `ok: false`, `blocked: install-failed`, `rolledBack`, the refused packages parsed from the DSH diagnostic (`incompatible`) and the install log, and the drift anchors return to their earlier values, so the download is still waiting and nothing half-applied is uploaded. The backup directory stays on disk.

## Version history

Every upload and merge is a commit on the current environment's branch in this device's snapshot store, so the store already is the history of this profile's configuration; the list never mixes environments. Which versions it holds depends on the backend: on WebDAV only this device's uploads and the snapshots it adopted are recorded, because the remote keeps no history (see [README.md §Sync backends](#sync-backends)). The page lists five versions at a time — when it was made, its short hash, and whether this device's DSH accepts the plugins it installs — with **Previous page** and **Next page** to move through older ones, and any of them can be written back to this device. A device that has just joined an environment has no snapshot store for it yet: opening the list then reads that environment's branch from the remote once (the same adoption a first download performs), so the versions other devices uploaded appear without a download first. When no remote is configured, the branch is missing there, or it cannot be reached, the list stays empty. **View diff** opens what that version introduced: the files it touched and their patch, compared with the version it replaced on this branch (for a merge commit, the tip it landed on).

- The list has two filters, and **Filter** applies them together: **From day** and **To day** name a calendar day (`YYYY-MM-DD`, precise to the day, either end may stay empty, and the same day twice is that one day), while the **Compatible**, **Conflict** and **Unknown** switches narrow by the verdict each row's chip shows — none checked means any. **All versions** clears both. A filter is applied before paging, so the pages are slices of the matching versions: page 1 is the newest five matches, page 2 the next five matches, and **Filter** and **All versions** return to page 1. A day is the local day of the machine running DSH, and a version's time is its commit time, so a row always falls inside the day it is filtered by. `history` takes `page` (one-based), `limit` (the page size), `from`, `to` and `compatibility`, answers with `filter` (the days, the instants they resolved to, and the verdicts) plus `page`, `limit`, `more`, `scanned` and `scanLimited`, and refuses a day that does not exist, a start day after the end day, or a verdict it does not know with `blocked: invalid-filter`.
- A compatibility filter cannot be pushed down to git: each verdict is judged on this device from the snapshot that version carries, so one page examines at most `(page − 1) × page size + 100` candidates from the newest version and collects one extra match to know whether another page exists. `scanned` says how many versions were examined, `more` says another page exists, and `scanLimited` says the scan window ended before the answer was complete — the page states that instead of pretending nothing older matched.
- `versionDiff` answers with those files — whether each was added, modified or deleted, its added and removed line counts, and whether it is binary — plus the patch. It is read-only and offline: only this profile's subtree is compared (the repository manifest describes the snapshot instead of being part of it), the patch paths are profile-relative, and a hash the repository does not know is `blocked: unknown-version`. A change above roughly 2,000 added and removed lines comes back as the file list alone, and a patch longer than 200 KB is cut; both set `truncated`. A binary file is listed without a patch.

Restoring a version previews what it would write — the files and the line-by-line difference against this device's configuration — and the current configuration is backed up first:

![The restore confirmation for an older version, listing the files it would write and the patch it would apply](docs/screenshots/restore-version-en.png)
- The preview carries that difference as `changes` when the call sends `withPatch: true`: every configuration file the restore would add, modify or delete with its added and removed line counts, the plugin data paths it would replace (compared by digest, never as a patch), and each file's own unified patch. The page shows it in two collapsed steps — a summary opens to the file list, a file opens to its own patch — so `−` lines are what this device holds now and `+` lines are what the version carries, right where a file is opened. The same two caps as `versionDiff` apply: above roughly 2,000 added and removed lines, or more than 200 KB of patches in total, the answer is the file list alone and `truncated` is set. Without `withPatch` the preview stays a file list.
- A version is restorable only when it is part of the current environment's history: a commit only on another branch is `blocked: not-in-history`, a hash the repository does not know is `blocked: unknown-version`, and a commit whose tree carries no snapshot is `blocked: no-snapshot`. A refusal never touches the profile.
- The version is read through a temporary detached worktree at that commit, so neither the branch tip nor the sync worktree moves. A later upload still records this device's current state instead of rewriting history.
- Mirroring follows a download: a configuration file the version carries is written, a file it does not carry is removed, and a plugin data path follows that version's manifest; a path the version never described is left alone. A restore does not add the version's data paths to this device's list: only paths you listed are uploaded again.
- The current profile is backed up first — a normal rollback point — so **Roll back** returns to the configuration that preceded the restore.
- A restore that would change anything asks first (`blocked: confirm`, `reason: restore`) and reports the unsynced local edits it would replace (`drift`) in the same answer. It never refreshes the sync anchors: the profile no longer matches the branch tip, so the next download reports the difference instead of silently overwriting the restored state.
- Moving package files runs the profile install, and the Host restart a download needs applies to a restore as well.
- A version whose plugins this DSH rejects is refused with `blocked: compatibility` when the restore would change package files, until `acceptCompatibility: true` accompanies the call. The preview carries the same verdict and details, and the restore dialog adds a risk checkbox before **Restore** becomes **Force restore**.

Versions another device pushed appear in the list after this device fetches them (**Check**, or a download).

## Settings page

The GitHub icon beside the **Settings sync** title opens this plugin's repository in a new tab. **Settings → Settings sync** holds the current environment (with **Create environment**, **Environments on the remote**, and **Rename environment**), one **Remote sync** card, **Portable archive**, and **Plugin data**.

**Remote sync** puts everything that talks to the remote in one card. An icon beside its title shows whether a remote is set up: a green check once it is, a grey circle with a dash while it is not; hover it for the words. Its first row names the **Sync target** — the backend and its address — and **Connection settings** opens the fields behind it: **Sync backend** with the connection fields that belong to it (a **Remote URL**, or a **WebDAV address** with a **User name** and a **Password**; see [README.md §Sync backends](#sync-backends)), the automatic-upload switch, the startup check switch, and the upload interval (a number of hours or days). Those fields are folded once a remote is configured, and open on their own on a device that has none, so the first setup is one step. Below them the card shows the branch head, plugin compatibility, pending changes, the rollback point, and the buttons. The last row is **View version history**: the list stays folded, and nothing is read from the Host until you open it.

The direct actions are icons, and each one shows its name when you hover it or move focus to it with the keyboard; a disabled icon still shows its name, so you can tell what it would do. Screen readers announce the same name. The actions, under the names their tooltips show:

- **Check** — fetches the current environment's branch and lists files that would change, without writing anything.
- **View diff** — above the pending file list; shows what **Download and apply** would write, compared with this device's configuration. The summary starts closed: opening it lists the files with their line counts, and opening a file shows the lines that apply would write for it. It is a preview, so nothing is written.
- **Upload to <environment>** — commits this device's state and pushes it to the current environment; the button and the line above it name the target so an upload cannot go to the wrong channel.
- **Download and apply** — backs up, mirrors, installs, and asks for a restart. It is disabled until the current backend's remote and an environment are selected.
- **Apply anyway** — appears only when the download would overwrite unsynced local edits.
- **Download anyway** — appears when the branch tip names plugins this DSH rejects; it re-runs the download with the compatibility consent after the details are shown.
- **View version history** — opens the version list, which lists five versions per page as when it was made and its short hash, with a **Compatible**, **Conflict**, or **Unknown** chip; **Previous page** and **Next page** move through older matches, **From day** / **To day** with **Filter** narrow the list to a day range and **All versions** clears it, and the three verdict switches narrow it by plugin compatibility; **View diff** opens that version's changed files and patch; **Restore** on a row previews what would change — the file list and the patch against this device's configuration, both collapsed — then writes that version. A conflicting version requires the risk checkbox before **Force restore** is enabled.
- **Report a problem** — opens a form for a GitHub issue; see [README.md §Reporting a problem](#reporting-a-problem).
 - **Portable archive** — the archive folder with its own **Export archive**, **Load a zip**, **Roll back the archive restore** and version history; see [README.md §Portable archive](#portable-archive).

The automatic upload is scheduled rather than immediate: the first change this device makes starts the clock, and the change is uploaded once the configured interval has passed. The interval is between 1 hour and 30 days; a later edit does not push the deadline back, so a six-hour interval means an upload at most every six hours. A deadline that comes due while DSH is not running is uploaded at the next start, and a manual **Upload** ends the wait and starts the clock again.

Choosing the other kind of backend asks first when this device still holds changes it has not uploaded: **Switch to WebDAV** (or **Switch to Git**) changes the backend and uploads nothing, **Keep the current backend** leaves the choice as it was, and the dialog says that snapshots the other backend already stored on this device stay where they are. Without such changes the choice is saved directly, and a switch never starts an automatic upload.

The page also shows the branch head (a long commit message is shortened; hovering shows it in full), how many commits this device is ahead of or behind, and the findings of a refused upload. The ahead/behind count is hidden on the WebDAV backend, because a collection has no commits to compare. When no environment is selected, the three actions are disabled and the page says why.

## Reporting a problem

**Report a problem**, next to the page title, opens a form. A report type (Bug, Feature request, Question) decides the rest: a bug report asks for what happened, steps to reproduce, expected behavior, and relevant log output; a feature request or a question asks only for one description field (labeled accordingly) and drops the other three, since they have nothing to fill in for those two types. Switching the type clears whatever that type does not use, so switching back starts clean.

The form also carries an **Automatically collected environment information** section, collapsed by default: this device's OS and architecture, the running DSH version, this plugin's version, the Node version, the `git` version, how the Host was launched, the profile name, and a few non-identifying facts about the sync configuration (the environment name and branch, whether it is the default one, how many environments exist, which sync backend is selected, whether a remote is configured, the branch name, the automatic-upload and startup-check switches, the upload interval, how many plugin data paths are listed, whether a snapshot exists, and the outcome of the last sync run). It never includes the repository URL, any absolute path, the device's hostname, or the local username. Opening the section shows the collected text; **Edit** unlocks it for changes, and **Restore collected values** discards an edit and brings back what was collected. An **Include environment information** switch leaves the whole section out of the report when turned off.

**Open on GitHub** scans the drafted report for anything that looks like a credential and refuses to continue if it finds one, then opens a prefilled issue page on this plugin's GitHub repository in a new tab — nothing is sent automatically, and the issue is only created once submitted there. The confirmation checkbox ("I checked this report for credentials or other private information before submitting.") must be checked first. A report long enough to exceed the browser's URL length limit is shortened before the tab opens and copied to the clipboard in full, so the rest can be pasted on GitHub; the environment section is never shortened. **Copy report** copies the full drafted text at any time.
## Configuration

The sync backend, its connection details and the selected environment normally come from the Settings page and are stored in `$DSH_HOME/settings-sync/state.json` (`environments`, `currentEnvironment`, and one state bucket per environment). A patch row may seed the remote for an unattended first launch:

```yaml
- id: settings-sync
  config:
    backend: git
    repoUrl: git@github.com:me/dsh-config.git
    branch: main
    autoPush: false
    autoPull: true
    uploadIntervalValue: 6
    uploadIntervalUnit: hour
```

Seeding only applies while no remote is configured yet, so a later change on the Settings page is never overwritten by the patch.

`backend` is `git` or `webdav`; a configuration written before the key existed, and an unknown value, is read as `git`. `repoUrl` belongs to the git backend, and `branch` names a branch there; on WebDAV `webdavUrl` replaces `repoUrl`, and `branch` is the directory the environment's snapshots live in. A patch row may seed `backend`, `webdavUrl` and `webdavUsername`. It never seeds `webdavPassword`: the patch layer is itself one of the synced files, so a password typed there would be uploaded, and the plugin does not read one. Type the password on the Settings page instead — it is written to `state.json` (mode `0600`) only, and the settings the page reads say whether one is set, never what it is.

`branch` is the branch of the **default** environment: it is where a profile synced before environments existed, and where a new profile starts. A patch row may also name `environment` (a display name or a branch id) to start in an environment this device already registered; an unknown name is ignored rather than created, because only a branch that carries a snapshot can be joined. Per-environment settings such as `dataPaths` follow the selected environment: saving the list while one environment is current does not change another's.

`uploadIntervalUnit` is `hour` or `day`, and the value is clamped to 1–720 hours or 1–30 days. A configuration written before the interval existed carries `debounceMs` instead; it is still accepted and migrated to whole hours, rounding up, so an existing patch row keeps working and a value below one hour becomes one hour.

`archiveDir` is the portable archive folder (see [README.md §Portable archive](#portable-archive)): an absolute path or one starting with `~/`, saved from the Settings page. It is one per device, and empty means `$DSH_HOME/settings-sync/archives/`.

## Requirements and limits

- DSH 0.2.3 or newer is required (`engines.dsh: >=0.2.3-0`). From that release a named WebServer route is admitted only for an authenticated peer, and `/settings-sync/api` declares `auth: 'required'`.
- `git` must be on `PATH` for both backends: this device's snapshot store is a git repository, and history, the three-way merge, rollback and restoring a version all run on it. On the git backend its credentials must already work for the remote (SSH agent, credential helper, or a token in the keychain); the plugin never prompts for them and never stores them.
- On the git backend the remote may be a brand new empty repository: the first upload creates that environment's branch and writes the snapshot into it, so no "initialize with a README" step is needed.
- The WebDAV server must support `PUT`, `GET`, `PROPFIND`, `MKCOL` and `DELETE`, plus HTTP Basic authentication. The first upload creates the environment's subdirectory and any missing segment of the base path; `index.json` is written last and deletion only touches the paths it names, so other files under that path are never changed. HTTPS is recommended, and a self-signed certificate is not accepted in this version. Deleting a remote environment on a server that refuses to delete a non-empty collection fails with that reason instead of leaving a half-deleted directory.
- The WebDAV account is the user name and password typed on the Settings page. They are sent as HTTP Basic, kept in `$DSH_HOME/settings-sync/state.json` with mode `0600`, and redacted out of every log line and error message, so a credential never reaches a page, a report or a snapshot.
- Archives are local files: export, load and restore never reach the remote, and loading reads only the `.zip` you pick. The reader accepts store and deflate only and refuses zip64 and split archives, with caps of 256 MB per file, 1 GB uncompressed in total, and 512 MB for the archive itself.
- The default environment's worktree is a normal git checkout under `$DSH_HOME/settings-sync/repo`; every additional environment has its own under `$DSH_HOME/settings-sync/environments/<branch>/repo`. Both are this device's snapshot store, so both can be inspected with ordinary git commands, and a worktree is created when its environment is first used. On the WebDAV backend the remote is not a git repository, so the history there is this device's alone (see [README.md §Sync backends](#sync-backends)).
- Environments are logical branches in one repository, not separate permissions or encryption. Anyone who can read the repository — or, on WebDAV, anyone holding the account for the base address — can read every environment; use separate repositories or separate base addresses when that is not acceptable.
- Sessions are deliberately out of scope. A session log is an append-only binary artifact bound to an absolute working directory, so it cannot be merged across devices; `/export` remains the way to carry one over.
- The engine is plain Node with no DSH imports (`lib/engine.js`, `lib/environments.js`, `lib/compat.js`, `lib/semver.js`, `lib/merge.js`, `lib/diff.js`,
`lib/secrets.js`, `lib/git.js`, `lib/backends/index.js`, `lib/backends/git.js`, `lib/backends/webdav.js`,
`lib/backends/webdav-tree.js`, `lib/zip.js`, `lib/archive.js`), and the WebDAV backend speaks HTTP through `node:http` / `node:https` instead of adding a runtime
dependency, so the same code can be driven from a shell script on a machine whose profile cannot start.

Developers: repository layout, commands and release steps live in AGENTS.md, and test rules in test/AGENTS.md.
