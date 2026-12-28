/**
 * Client half of the settings-sync bundle: one Settings page that shows the
 * repository state and drives upload, download, and apply.
 *
 * The page talks to the Host through the plugin's own same-origin route, so it
 * needs no generated Remote namespace and no dependency on another package.
 */
window.__ModuleLoader__.load({
  id: '@zlink-cloudtech/dsh-settings-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NAMESPACE = 'settings-sync'
    const API = '/settings-sync/api'
    /**
     * This plugin's source repository. The page links to it from the title; a
     * contract test keeps it equal to the `repository` field of package.json.
     */
    const REPOSITORY_URL = 'https://github.com/zlink-cloudtech/dsh-settings-sync'

    const EN = {
      'Settings sync': 'Settings sync',
      'Open the GitHub repository': 'Open the GitHub repository',
      'Back up and restore this profile through a git repository or a WebDAV server.': 'Back up and restore this profile through a git repository or a WebDAV server.',
      'Remote URL': 'Remote URL',
      'Branch': 'Branch',
      'Sync backend': 'Sync backend',
      'Git repository': 'Git repository',
      'WebDAV': 'WebDAV',
      'Git': 'Git',
      'WebDAV address': 'WebDAV address',
      'User name': 'User name',
      'Password': 'Password',
      'Optional; stored on this device only': 'Optional; stored on this device only',
      'Saved; leave empty to keep it': 'Saved; leave empty to keep it',
      'A password is saved on this device and is never shown again.': 'A password is saved on this device and is never shown again.',
      'No password is saved on this device.': 'No password is saved on this device.',
      'Clear the saved password': 'Clear the saved password',
      'Each environment is a directory under the base address; credentials are stored on this device and never uploaded. The server must support PUT, PROPFIND, MKCOL, and DELETE, and self-signed certificates are not supported.': 'Each environment is a directory under the base address; credentials are stored on this device and never uploaded. The server must support PUT, PROPFIND, MKCOL, and DELETE, and self-signed certificates are not supported.',
      'Switch the sync backend?': 'Switch the sync backend?',
      'Switch to {backend}': 'Switch to {backend}',
      'Keep the current backend': 'Keep the current backend',
      'Switching does not upload anything. Changes that are still pending stay on this device until you upload them.': 'Switching does not upload anything. Changes that are still pending stay on this device until you upload them.',
      'Snapshots the other backend already stored on this device are left where they are.': 'Snapshots the other backend already stored on this device are left where they are.',
      'Sync target': 'Sync target',
      'Configure a WebDAV address first.': 'Configure a WebDAV address first.',
      'Automatic upload': 'Automatic upload',
      'Upload interval': 'Upload interval',
      'hours': 'hours',
      'days': 'days',
      'Check on startup': 'Check on startup',
      'A change on this device is uploaded once the interval has passed.':
        'A change on this device is uploaded once the interval has passed.',
      'Save': 'Save',
      'Check': 'Check',
      'Upload': 'Upload',
      'Download and apply': 'Download and apply',
      'Not configured': 'Not configured',
      'Configured': 'Configured',
      'Branch head': 'Branch head',
      'No commits yet': 'No commits yet',
      'Pending changes': 'Pending changes',
      'Nothing pending': 'Nothing pending',
      'Overwrite and apply': 'Overwrite and apply',
      'This device already has its own configuration. Downloading replaces it with the repository state.': 'This device already has its own configuration. Downloading replaces it with the repository state.',
      'The download will write: {files}': 'The download will write: {files}',
      'The download will delete: {files}': 'The download will delete: {files}',
      '{count} patch row(s) in cordis.patch.yml': '{count} patch row(s) in cordis.patch.yml',
      'Plugins this device has and the repository does not: {files}': 'Plugins this device has and the repository does not: {files}',
      'This device has its own configuration; the first download asks before replacing it.': 'This device has its own configuration; the first download asks before replacing it.',
      'Cancel': 'Cancel',
      'Uploading…': 'Uploading…',
      'Downloading…': 'Downloading…',
      'Checking…': 'Checking…',
      'Saved configuration.': 'Saved configuration.',
      'Uploaded.': 'Uploaded.',
      'Nothing to upload.': 'Nothing to upload.',
      'The repository is already up to date.': 'The repository is already up to date.',
      'Configure a remote URL first.': 'Configure a remote URL first.',
      'The repository holds no configuration snapshot yet. Upload from one device first.': 'The repository holds no configuration snapshot yet. Upload from one device first.',
      'The repository is empty. Upload from one device to seed it.': 'The repository is empty. Upload from one device to seed it.',
      'The repository has no configuration yet; upload seeds it.': 'The repository has no configuration yet; upload seeds it.',
      'Uploaded; the repository was empty and now carries this configuration.': 'Uploaded; the repository was empty and now carries this configuration.',
      'will upload': 'will upload',
      'will write': 'will write',
      'will delete': 'will delete',
      '{count} will be deleted': '{count} will be deleted',
      'Roll back': 'Roll back',
      'Rolling back…': 'Rolling back…',
      'Rollback point': 'Rollback point',
      'No rollback point': 'No rollback point',
      'A backup taken before the download is kept at {path}.': 'A backup taken before the download is kept at {path}.',
      'Rolled back to the configuration from {at}.': 'Rolled back to the configuration from {at}.',
      'Restored: {files}': 'Restored: {files}',
      'Deleted again: {files}': 'Deleted again: {files}',
      'Nothing to roll back yet. Apply a download first.': 'Nothing to roll back yet. Apply a download first.',
      '{count} earlier rollback point(s) remain available.': '{count} earlier rollback point(s) remain available.',
      'The backup for this rollback point is missing; restore it by hand from the path below.': 'The backup for this rollback point is missing; restore it by hand from the path below.',
      'The download removed these files, which the repository does not carry: {files}': 'The download removed these files, which the repository does not carry: {files}',
      'The download deleted this file, which the repository does not carry: {files}': 'The download deleted this file, which the repository does not carry: {files}',
      'Applied. Restart the Host to load the new configuration.': 'Applied. Restart the Host to load the new configuration.',
      'This device has unsynced edits to: {files}': 'This device has unsynced edits to: {files}',
      'Refused to upload: {count} credential-shaped value(s) found.': 'Refused to upload: {count} credential-shaped value(s) found.',
      'The merge left conflicts in: {files}': 'The merge left conflicts in: {files}',
      'The sync worktree has uncommitted changes; run an upload first.': 'The sync worktree has uncommitted changes; run an upload first.',
      'The repository could not be merged with this device\'s snapshots: {reason}': 'The repository could not be merged with this device\'s snapshots: {reason}',
      'Restart required': 'Restart required',
      'Run `dsh {profile}` again (or restart the desktop app) to load the downloaded configuration.':
        'Run `dsh {profile}` again (or restart the desktop app) to load the downloaded configuration.',
      'Notes': 'Notes',
      'Conflicts': 'Conflicts',
      'Findings': 'Findings',
      'Loading…': 'Loading…',
      'The settings API is unavailable. Reload the page after the Host finishes starting.':
        'The settings API is unavailable. Reload the page after the Host finishes starting.',
      'Ahead {ahead} · behind {behind}': 'Ahead {ahead} · behind {behind}',
      '{count} file(s) differ from the repository': '{count} file(s) differ from the repository',
      'The package install failed: {log}': 'The package install failed: {log}',
      'Packages installed.': 'Packages installed.',
      'This page syncs the profile configuration (package.json, cordis.patch.yml, pnpm-lock.yaml, pnpm-workspace.yaml) plus the plugin data paths you add below. Everything else stays on this device.':
        'This page syncs the profile configuration (package.json, cordis.patch.yml, pnpm-lock.yaml, pnpm-workspace.yaml) plus the plugin data paths you add below. Everything else stays on this device.',
      'remote-only': 'remote only',
      'local-only': 'local only',
      modified: 'modified',
      same: 'same',
      written: 'written',
      removed: 'removed',
      'Plugin data': 'Plugin data',
      'Files and folders under the Harness home that plugins keep their own settings in.':
        'Files and folders under the Harness home that plugins keep their own settings in.',
      'Browse…': 'Browse…',
      'No data paths yet.': 'No data paths yet.',
      'Remove': 'Remove',
      'Recommended list': 'Recommended list',
      'Add': 'Add',
      'Choose a file or folder': 'Choose a file or folder',
      'Home': 'Harness home',
      'Select this folder': 'Select this folder',
      'Close': 'Close',
      'Warnings for {path}': 'Warnings for {path}',
      'Add anyway': 'Add anyway',
      '{size} in {count} file(s)': '{size} in {count} file(s)',
      'This path is already in the list.': 'This path is already in the list.',
      'This path usually holds credentials. Anyone who can read the repository can read it, and git history keeps it even after a later deletion.':
        'This path usually holds credentials. Anyone who can read the repository can read it, and git history keeps it even after a later deletion.',
      'This path can be very large. The repository grows with it and every upload reads it again.':
        'This path can be very large. The repository grows with it and every upload reads it again.',
      'This path holds data a plugin rebuilds automatically; restoring it can bring back stale state.':
        'This path holds data a plugin rebuilds automatically; restoring it can bring back stale state.',
      'This path holds MCP connector settings, including request headers that may carry credentials.':
        'This path holds MCP connector settings, including request headers that may carry credentials.',
      'Workspace list': 'Workspace list',
      'Remote hosts': 'Remote hosts',
      'Windows MCP versions': 'Windows MCP versions',
      'Task board': 'Task board',
      'Global instructions': 'Global instructions',
      'Plugin Market favorites': 'Plugin Market favorites',
      'Version history': 'Version history',
      'Every upload is a version. Restoring one writes its configuration to this device; the current configuration is backed up first.':
        'Every upload is a version. Restoring one writes its configuration to this device; the current configuration is backed up first.',
      'History comes from this device\'s own sync records; a version another device uploaded appears only after you check or download it.': 'History comes from this device\'s own sync records; a version another device uploaded appears only after you check or download it.',
      'Refresh': 'Refresh',
      'Loading versions…': 'Loading versions…',
      'No versions yet.': 'No versions yet.',
      'From day': 'From day',
      'To day': 'To day',
      'Filter': 'Filter',
      'All versions': 'All versions',
      'Previous page': 'Previous page',
      'Next page': 'Next page',
      'Page {page} · {count} per page': 'Page {page} · {count} per page',
      'No versions on this page.': 'No versions on this page.',
      'Versions from {from} to {to}': 'Versions from {from} to {to}',
      'Versions since {from}': 'Versions since {from}',
      'Versions up to {to}': 'Versions up to {to}',
      'No versions match this filter.': 'No versions match this filter.',
      'The start day is after the end day.': 'The start day is after the end day.',
      'Only the newest {count} versions were examined; older ones may match.':
        'Only the newest {count} versions were examined; older ones may match.',
      'Restore': 'Restore',
      'Restoring…': 'Restoring…',
      'Restore this version?': 'Restore this version?',
      'Version {hash} from {at}': 'Version {hash} from {at}',
      'The restore will write: {files}': 'The restore will write: {files}',
      'The restore will delete: {files}': 'The restore will delete: {files}',
      'The restore would replace unsynced edits to: {files}': 'The restore would replace unsynced edits to: {files}',
      'The current configuration is backed up before anything is written.':
        'The current configuration is backed up before anything is written.',
      'This device already matches that version.': 'This device already matches that version.',
      'Restored the configuration from {at}.': 'Restored the configuration from {at}.',
      'This version does not carry these files, so they were removed: {files}':
        'This version does not carry these files, so they were removed: {files}',
      'That version is no longer available.': 'That version is no longer available.',
      'That version is not in the branch history yet; download the branch first.':
        'That version is not in the branch history yet; download the branch first.',
      'That version carries no configuration snapshot.': 'That version carries no configuration snapshot.',
      'Plugin compatibility': 'Plugin compatibility',
      'Compatible': 'Compatible',
      'Conflict': 'Conflict',
      'Unknown': 'Unknown',
      'Compatibility details': 'Compatibility details',
      '{plugin} requires {requirement} {range}; this DSH is {version}.':
        '{plugin} requires {requirement} {range}; this DSH is {version}.',
      '{plugin} requires {requirement} {range}; this device is {platform}.':
        '{plugin} requires {requirement} {range}; this device is {platform}.',
      'Not verifiable on this device: {plugins}': 'Not verifiable on this device: {plugins}',
      'This repository configuration has plugin conflicts with this DSH ({version}).':
        'This repository configuration has plugin conflicts with this DSH ({version}).',
      'The plugin compatibility of this repository cannot be verified on this device.':
        'The plugin compatibility of this repository cannot be verified on this device.',
      'This version has plugin conflicts with this DSH ({version}).':
        'This version has plugin conflicts with this DSH ({version}).',
      'This version cannot be verified on this device.': 'This version cannot be verified on this device.',
      'Restore anyway, accepting the risk': 'Restore anyway, accepting the risk',
      'Force restore': 'Force restore',
      'View diff': 'View diff',
      'Changes in this version': 'Changes in this version',
      'No changes in this version.': 'No changes in this version.',
      '{count} file(s) changed': '{count} file(s) changed',
      'Added': 'Added',
      'Modified': 'Modified',
      'Deleted': 'Deleted',
      'Binary file': 'Binary file',
      'This change is too large to show as a diff; the files are listed above.':
        'This change is too large to show as a diff; the files are listed above.',
      'The diff is cut off; only the first part is shown.':
        'The diff is cut off; only the first part is shown.',
      'What the download would change': 'What the download would change',
      '− is this device now; + is what the target carries.':
        '− is this device now; + is what the target carries.',
      'Plugin data is compared by digest and is not shown as a patch.':
        'Plugin data is compared by digest and is not shown as a patch.',
      '{count} file(s) would change': '{count} file(s) would change',
      'Nothing would change.': 'Nothing would change.',
      'Download anyway': 'Download anyway',
      'Repair plugin compatibility': 'Repair plugin compatibility',
      'Recommended': 'Recommended',
      'Switch DSH to a compatible version': 'Switch DSH to a compatible version',
      'DSH {version} accepts every plugin in this configuration. Switch DSH yourself; this page changes nothing until you do.': 'DSH {version} accepts every plugin in this configuration. Switch DSH yourself; this page changes nothing until you do.',
      'Run this command to switch, then download again:': 'Run this command to switch, then download again:',
      'Use the updater of the DSH desktop app to install version {version}, then download again.': 'Use the updater of the DSH desktop app to install version {version}, then download again.',
      'Copy command': 'Copy command',
      'Switch DSH myself': 'Switch DSH myself',
      'Change the plugins on this device': 'Change the plugins on this device',
      'Choose an action': 'Choose an action',
      'Keep it and exempt this DSH version (risky)': 'Keep it and exempt this DSH version (risky)',
      'An exemption makes DSH load a plugin that does not declare support for this version. It can crash DSH or lose data.': 'An exemption makes DSH load a plugin that does not declare support for this version. It can crash DSH or lose data.',
      'I accept the risk of the exemption': 'I accept the risk of the exemption',
      'Every plugin needs an action before the changes can be applied.': 'Every plugin needs an action before the changes can be applied.',
      '{plugin} requires {requirements}; this DSH is {version}.': '{plugin} requires {requirements}; this DSH is {version}.',
      'Or change the plugins on this device': 'Or change the plugins on this device',
      'These changes only edit the copy applied to this device; the repository snapshot stays as it is.': 'These changes only edit the copy applied to this device; the repository snapshot stays as it is.',
      'Replace with {version}': 'Replace with {version}',
      'Remove this plugin': 'Remove this plugin',
      'No compatible version was found for this plugin.': 'No compatible version was found for this plugin.',
      'No automatic repair is available. Upgrade DSH, or update or remove these plugins on the device that uploaded the configuration. To apply it unchanged, cancel and use the force option, accepting the risk.': 'No automatic repair is available. Upgrade DSH, or update or remove these plugins on the device that uploaded the configuration. To apply it unchanged, cancel and use the force option, accepting the risk.',
      'Apply selected changes': 'Apply selected changes',
      'Applying…': 'Applying…',
      'The repair options changed since they were shown. Review them again.': 'The repair options changed since they were shown. Review them again.',
      'The repair options changed. Start the download or restore again to see the current ones.': 'The repair options changed. Start the download or restore again to see the current ones.',
      'The repaired configuration could not be installed.': 'The repaired configuration could not be installed.',
      'This device was rolled back to its previous configuration.': 'The previous configuration of this device was restored.',
      'The previous configuration was not restored automatically.': 'The previous configuration was not restored automatically.',
      'The installer still found incompatible plugins:': 'The installer still found incompatible plugins:',
      'Install log': 'Install log',
      'Restore with repairs…': 'Restore with repairs…',
      'Review repairs…': 'Review repairs…',
      'Report a problem': 'Report a problem',
      'Open an issue for this plugin on GitHub, with a few technical details filled in for you.': 'Open an issue for this plugin on GitHub, with a few technical details filled in for you.',
      'Report a problem…': 'Report a problem…',
      'Report type': 'Report type',
      'Bug': 'Bug',
      'Feature request': 'Feature request',
      'Question': 'Question',
      'What happened?': 'What happened?',
      'What would you like?': 'What would you like?',
      'Your question': 'Your question',
      'Describe the feature you would like, and why it would help.': 'Describe the feature you would like, and why it would help.',
      'Ask your question here.': 'Ask your question here.',
      'What did you do, what happened, and what did you expect instead?': 'What did you do, what happened, and what did you expect instead?',
      'Steps to reproduce': 'Steps to reproduce',
      'Expected behavior': 'Expected behavior',
      'Relevant log output': 'Relevant log output',
      'Automatically collected environment information': 'Automatically collected environment information',
      'Collected automatically from this device; you can review it and edit it before sending.': 'Collected automatically from this device; you can review it and edit it before sending.',
      'Edit': 'Edit',
      'Lock': 'Lock',
      'Restore collected values': 'Restore collected values',
      'Include environment information': 'Include environment information',
      'The environment section on GitHub will be left blank.': 'The environment section on GitHub will be left blank.',
      'Could not collect environment information.': 'Could not collect environment information.',
      'I checked this report for credentials or other private information before submitting.': 'I checked this report for credentials or other private information before submitting.',
      'Open on GitHub': 'Open on GitHub',
      'Copy report': 'Copy report',
      'Copied.': 'Copied.',
      'Please describe what happened.': 'Please describe what happened.',
      'Please confirm the report has no credentials before submitting.': 'Please confirm the report has no credentials before submitting.',
      'This report contains what looks like a credential and was not sent: {files}': 'This report contains what looks like a credential and was not sent: {files}',
      'The report is long; it was shortened before opening GitHub, and the full text was copied to your clipboard so you can paste it there.': 'The report is long; it was shortened before opening GitHub, and the full text was copied to your clipboard so you can paste it there.',
      'The browser blocked the new tab. Use this link instead:': 'The browser blocked the new tab. Use this link instead:',
      'Could not determine this plugin\'s repository, so a report cannot be opened.': 'Could not determine this plugin\'s repository, so a report cannot be opened.',
      'Environment': 'Environment',
      'One branch per environment in the same repository: logical separation, not access control, so whoever can read the repository can read every environment.': 'One branch per environment in the same repository: logical separation, not access control, so whoever can read the repository can read every environment.',
      'Each environment keeps its own snapshots, history, rollback points, pending changes, and automatic-upload timer.': 'Each environment keeps its own snapshots, history, rollback points, pending changes, and automatic-upload timer.',
      'Current environment': 'Current environment',
      'Select an environment…': 'Select an environment…',
      'None selected': 'None selected',
      'Default': 'Default',
      'Active': 'Active',
      'Create environment': 'Create environment',
      'Create an environment': 'Create an environment',
      'Each environment owns one branch in the same repository; the first upload creates it.': 'Each environment owns one branch in the same repository; the first upload creates it.',
      'Environment name': 'Environment name',
      'For example: Work': 'For example: Work',
      'Branch (optional)': 'Branch (optional)',
      'Leave empty to derive one from the name under env/.': 'Leave empty to derive one from the name under env/.',
      'Creating…': 'Creating…',
      '{branch} is not a valid branch name.': '{branch} is not a valid branch name.',
      'The branch {branch} already exists or is already in use.': 'The branch {branch} already exists or is already in use.',
      'An environment with this name already exists.': 'An environment with this name already exists.',
      'Create': 'Create',
      'About environments': 'About environments',
      'Names are free text (Chinese is fine) and unique on this device; when an environment is created you either name its branch or let one be derived, and that branch belongs to that environment only.': 'Names are free text (Chinese is fine) and unique on this device; when an environment is created you either name its branch or let one be derived, and that branch belongs to that environment only.',
      'Environments on the remote': 'Environments on the remote',
      'Find environments': 'Find environments',
      '{ahead} version(s) to upload, {behind} version(s) to download': '{ahead} version(s) to upload, {behind} version(s) to download',
      '↑ versions to upload · ↓ versions to download': '↑ versions to upload · ↓ versions to download',
      'Looking for environments…': 'Looking for environments…',
      'Join': 'Join',
      'Join {name}': 'Join {name}',
      'Already added': 'Already added',
      'This device already has an environment named {name}; rename it before joining.': 'This device already has an environment named {name}; rename it before joining.',
      'Delete {name}': 'Delete {name}',
      'Delete the remote environment {name}?': 'Delete the remote environment {name}?',
      'This environment is not on this device. Deleting it removes the branch {branch} and its snapshots from the remote; no device can join it afterwards.': 'This environment is not on this device. Deleting it removes the branch {branch} and its snapshots from the remote; no device can join it afterwards.',
      'Confirm deleting the remote branch': 'Confirm deleting the remote branch',
      'Tick the confirmation before deleting the remote branch.': 'Tick the confirmation before deleting the remote branch.',
      'Deleted the remote environment {name}.': 'Deleted the remote environment {name}.',
      'No environment was found on the remote.': 'No environment was found on the remote.',
      'A remote branch with no snapshot of this profile is not listed.': 'A remote branch with no snapshot of this profile is not listed.',
      'Rename environment': 'Rename environment',
      'Rename': 'Rename',
      'The display name only; the branch and its history stay as they are.': 'The display name only; the branch and its history stay as they are.',
      'Remove the environment {name} from this device?': 'Remove the environment {name} from this device?',
      'The remote branch {branch} is kept unless you delete it below. Anyone who can read the repository can still read its snapshots.': 'The remote branch {branch} is kept unless you delete it below. Anyone who can read the repository can still read its snapshots.',
      'Also delete the remote branch': 'Also delete the remote branch',
      'Select an environment first.': 'Select an environment first.',
      'Uploads and downloads apply to {name} ({branch}).': 'Uploads and downloads apply to {name} ({branch}).',
      'Upload to {name}': 'Upload to {name}',
      'Portable archive': 'Portable archive',
      'Remote sync': 'Remote sync',
      'Connection settings': 'Connection settings',
      'Hide connection settings': 'Hide connection settings',
      'View version history': 'View version history',
      'Hide version history': 'Hide version history',
      'Every upload is a version.': 'Every upload is a version.',
      'Export archive': 'Export archive',
      'Exporting…': 'Exporting…',
      'The archive belongs to another profile.': 'The archive belongs to another profile.',
      'The archive carries credential-shaped values: {count}.': 'The archive carries credential-shaped values: {count}.',
      'The archive path must name an existing .zip file.': 'The archive path must name an existing .zip file.',
      'The archive is damaged or was not written by this plugin.': 'The archive is damaged or was not written by this plugin.',
      'Switch to {name}?': 'Switch to {name}?',
      'Uploads and downloads would then act on it. You can also pick it later in the environment menu above.': 'Uploads and downloads would then act on it. You can also pick it later in the environment menu above.',
      'Switch to it': 'Switch to it',
      'Stay on the current environment': 'Stay on the current environment',
      'Upload and switch': 'Upload and switch',
      'Switch without uploading': 'Switch without uploading',
      'Versions of {name} ({branch}).': 'Versions of {name} ({branch}).',
      'Create an environment to start syncing.': 'Create an environment to start syncing.',
      'Please name the environment.': 'Please name the environment.',
      'Created the environment {name}.': 'Created the environment {name}.',
      'Switched to {name}.': 'Switched to {name}.',
      'Removed the environment {name}.': 'Removed the environment {name}.',
      'Renamed the environment to {name}.': 'Renamed the environment to {name}.',
      'Joined {name}. Switch to it in the environment menu above.': 'Joined {name}. Switch to it in the environment menu above.',
      'No environment is selected; create or choose one first.': 'No environment is selected; create or choose one first.',
      'Default environment': 'Default environment',
      'This device\'s configuration already has the same content as this archive.': 'This device\'s configuration already has the same content as this archive.',
      'Nothing to roll back yet. Restore an archive first.': 'Nothing to roll back yet. Restore an archive first.',
      'These files changed after that apply: {files}': 'These files changed after that apply: {files}',
      'The archive is larger than this plugin can read; sync it through git or WebDAV instead.': 'The archive is larger than this plugin can read; sync it through git or WebDAV instead.',
      'This device has no configuration files to export.': 'This device has no configuration files to export.',
      'That archive is no longer in the archive folder.': 'That archive is no longer in the archive folder.',
      'Exported {count} file(s) as {name}.': 'Exported {count} file(s) as {name}.',
      'The archive folder already holds this archive as {name}.': 'The archive folder already holds this archive as {name}.',
      '{name} is already in the archive folder.': '{name} is already in the archive folder.',
      'Loaded the archive as {name}. Restore it from the list to apply it.': 'Loaded the archive as {name}. Restore it from the list to apply it.',
      'The archive folder is back to the default.': 'The archive folder is back to the default.',
      'The archive folder is now {path}.': 'The archive folder is now {path}.',
      'Changes in this archive': 'Changes in this archive',
      'compared with {name}': 'compared with {name}',
      'Restored the configuration from the archive {name}.': 'Restored the configuration from the archive {name}.',
      'Rolling back now undoes those later changes too.': 'Rolling back now undoes those later changes too.',
      'Roll back anyway': 'Roll back anyway',
      'A backup taken before the restore is kept at {path}.': 'A backup taken before the restore is kept at {path}.',
      'Each .zip in the archive folder is one version of this device\'s configuration. It is kept apart from remote sync: exporting, loading and restoring never touch the repository or its history.': 'Each .zip in the archive folder is one version of this device\'s configuration. It is kept apart from remote sync: exporting, loading and restoring never touch the repository or its history.',
      'Archive folder': 'Archive folder',
      'Choose the archive folder': 'Choose the archive folder',
      'Load a zip': 'Load a zip',
      'Copies a .zip into the archive folder; nothing is applied.': 'Copies a .zip into the archive folder; nothing is applied.',
      'Roll back the archive restore': 'Roll back the archive restore',
      'Undoes the archive restore from {at}.': 'Undoes the archive restore from {at}.',
      'Every export or loaded zip is a version.': 'Every export or loaded zip is a version.',
      'Restoring an archive writes it to this device; the current configuration is backed up first and the archive rollback undoes it.': 'Restoring an archive writes it to this device; the current configuration is backed up first and the archive rollback undoes it.',
      'Not listed: {foreign} archive(s) of another profile, {corrupt} unreadable file(s).': 'Not listed: {foreign} archive(s) of another profile, {corrupt} unreadable file(s).',
      'Choose a zip to load': 'Choose a zip to load',
      'Up one level': 'Up one level',
      'Default folder': 'Default folder',
      'Show hidden items': 'Show hidden items',
      'Use this folder': 'Use this folder',
      'Pick a .zip exported by this plugin; it is checked, then copied into the archive folder.': 'Pick a .zip exported by this plugin; it is checked, then copied into the archive folder.',
    }

    const ZH = {
      'Settings sync': '配置同步',
      'Open the GitHub repository': '打开 GitHub 仓库',
      'Back up and restore this profile through a git repository or a WebDAV server.': '通过 git 仓库或 WebDAV 服务器备份与恢复当前 profile 的配置。',
      'Remote URL': '远端地址',
      'Branch': '分支',
      'Sync backend': '同步后端',
      'Git repository': 'Git 仓库',
      'WebDAV': 'WebDAV',
      'Git': 'Git',
      'WebDAV address': 'WebDAV 地址',
      'User name': '用户名',
      'Password': '密码',
      'Optional; stored on this device only': '可选；只保存在本机',
      'Saved; leave empty to keep it': '已保存；留空表示不修改',
      'A password is saved on this device and is never shown again.': '本机已保存密码，页面不会再次显示它。',
      'No password is saved on this device.': '本机没有保存密码。',
      'Clear the saved password': '清除已保存的密码',
      'Each environment is a directory under the base address; credentials are stored on this device and never uploaded. The server must support PUT, PROPFIND, MKCOL, and DELETE, and self-signed certificates are not supported.': '基地址下每个环境一个目录；凭据只保存在本机，不会上传；服务器需支持 PUT、PROPFIND、MKCOL、DELETE，且不支持自签证书。',
      'Switch the sync backend?': '切换同步后端？',
      'Switch to {backend}': '切换到 {backend}',
      'Keep the current backend': '保留当前后端',
      'Switching does not upload anything. Changes that are still pending stay on this device until you upload them.': '切换不会上传任何内容；尚未上传的改动仍留在本机，等你自己上传。',
      'Snapshots the other backend already stored on this device are left where they are.': '另一个后端已保存在本机的快照目录保持原样。',
      'Sync target': '同步目标',
      'Configure a WebDAV address first.': '请先填写 WebDAV 地址。',
      'Automatic upload': '自动上传',
      'Upload interval': '上传间隔',
      'hours': '小时',
      'days': '天',
      'Check on startup': '启动时检查',
      'A change on this device is uploaded once the interval has passed.': '本机改动会在间隔到达后自动上传一次。',
      'Save': '保存',
      'Check': '检查',
      'Upload': '上传',
      'Download and apply': '下载并应用',
      'Not configured': '未配置',
      'Configured': '已配置',
      'Branch head': '分支最新提交',
      'No commits yet': '尚无提交',
      'Pending changes': '待同步变更',
      'Nothing pending': '没有待同步内容',
      'Overwrite and apply': '确认覆盖并应用',
      'This device already has its own configuration. Downloading replaces it with the repository state.': '本机已有自己的配置。下载会用仓库状态覆盖本机配置。',
      'The download will write: {files}': '将会写入：{files}',
      'The download will delete: {files}': '将会删除：{files}',
      '{count} patch row(s) in cordis.patch.yml': 'cordis.patch.yml 中有 {count} 条配置行',
      'Plugins this device has and the repository does not: {files}': '本机有、仓库没有的插件：{files}',
      'This device has its own configuration; the first download asks before replacing it.': '本机已有自己的配置，首次下载会先要求确认。',
      'Cancel': '取消',
      'Uploading…': '正在上传…',
      'Downloading…': '正在下载…',
      'Checking…': '正在检查…',
      'Saved configuration.': '配置已保存。',
      'Uploaded.': '已上传。',
      'Nothing to upload.': '没有需要上传的内容。',
      'The repository is already up to date.': '仓库已是最新。',
      'Configure a remote URL first.': '请先填写远端地址。',
      'The repository holds no configuration snapshot yet. Upload from one device first.': '仓库还没有任何配置快照，请先从一台设备上传。',
      'The repository is empty. Upload from one device to seed it.': '仓库是空的，请先在一台设备上传。',
      'The repository has no configuration yet; upload seeds it.': '仓库里还没有配置，上传会写入本机配置。',
      'Uploaded; the repository was empty and now carries this configuration.': '已上传；仓库原本是空的，现在保存了本机配置。',
      'will upload': '将上传',
      'will write': '将写入',
      'will delete': '将删除',
      '{count} will be deleted': '{count} 个将被删除',
      'Roll back': '回滚',
      'Rolling back…': '正在回滚…',
      'Rollback point': '回滚点',
      'No rollback point': '没有回滚点',
      'A backup taken before the download is kept at {path}.': '应用前的备份保存在 {path}。',
      'Rolled back to the configuration from {at}.': '已回滚到 {at} 的配置。',
      'Restored: {files}': '已恢复：{files}',
      'Deleted again: {files}': '已再次删除：{files}',
      'Nothing to roll back yet. Apply a download first.': '还没有可回滚的内容，请先执行一次下载并应用。',
      '{count} earlier rollback point(s) remain available.': '还有 {count} 个更早的回滚点可用。',
      'The backup for this rollback point is missing; restore it by hand from the path below.': '这个回滚点的备份已丢失，请按下方的路径手工恢复。',
      'The download removed these files, which the repository does not carry: {files}': '下载同时删除了仓库没有的文件：{files}',
      'The download deleted this file, which the repository does not carry: {files}': '下载同时删除了仓库没有的文件：{files}',
      'Applied. Restart the Host to load the new configuration.': '已应用。重启 Host 后新配置生效。',
      'This device has unsynced edits to: {files}': '本机有未同步的修改：{files}',
      'Refused to upload: {count} credential-shaped value(s) found.': '已拒绝上传：发现 {count} 处疑似凭据内容。',
      'The merge left conflicts in: {files}': '合并存在冲突：{files}',
      'The sync worktree has uncommitted changes; run an upload first.': '同步工作树有未提交改动，请先上传。',
      'The repository could not be merged with this device\'s snapshots: {reason}': '无法把仓库内容与本机的同步快照合并：{reason}',
      'Restart required': '需要重启',
      'Run `dsh {profile}` again (or restart the desktop app) to load the downloaded configuration.':
        '请重新执行 `dsh {profile}`（或重启桌面应用）以加载下载的配置。',
      'Notes': '说明',
      'Conflicts': '冲突',
      'Findings': '检出项',
      'Loading…': '加载中…',
      'The settings API is unavailable. Reload the page after the Host finishes starting.':
        '设置接口不可用，请等 Host 启动完成后刷新页面。',
      'Ahead {ahead} · behind {behind}': '领先 {ahead} · 落后 {behind}',
      '{count} file(s) differ from the repository': '与仓库有 {count} 个文件不同',
      'The package install failed: {log}': '依赖安装失败：{log}',
      'Packages installed.': '依赖已安装。',
      'This page syncs the profile configuration (package.json, cordis.patch.yml, pnpm-lock.yaml, pnpm-workspace.yaml) plus the plugin data paths you add below. Everything else stays on this device.':
        '本页同步 profile 配置（package.json、cordis.patch.yml、pnpm-lock.yaml、pnpm-workspace.yaml），以及你在下面添加的插件数据路径。其余内容都留在本机。',
      'remote-only': '仅远端',
      'local-only': '仅本机',
      modified: '已修改',
      same: '一致',
      written: '已写入',
      removed: '已删除',
      'Plugin data': '插件数据',
      'Files and folders under the Harness home that plugins keep their own settings in.':
        '插件保存在 Harness 主目录里的文件与目录，用来记住各自的设置。',
      'Browse…': '浏览…',
      'No data paths yet.': '还没有选择任何路径。',
      'Remove': '移除',
      'Recommended list': '推荐清单',
      'Add': '添加',
      'Choose a file or folder': '选择文件或目录',
      'Home': 'Harness 主目录',
      'Select this folder': '选择当前目录',
      'Close': '关闭',
      'Warnings for {path}': '{path} 的提醒',
      'Add anyway': '仍然添加',
      '{size} in {count} file(s)': '{size}，共 {count} 个文件',
      'This path is already in the list.': '这个路径已经在清单里了。',
      'This path usually holds credentials. Anyone who can read the repository can read it, and git history keeps it even after a later deletion.':
        '这个路径通常存放凭据。能读到仓库的人都能读到它；即使之后删掉，git 历史里仍然可以查到。',
      'This path can be very large. The repository grows with it and every upload reads it again.':
        '这个路径可能非常大。仓库会跟着变大，而且每次上传都要重新读一遍。',
      'This path holds data a plugin rebuilds automatically; restoring it can bring back stale state.':
        '这个路径里是插件能自动重建的数据，恢复过来可能带回已经过期的状态。',
      'This path holds MCP connector settings, including request headers that may carry credentials.':
        '这个路径里是 MCP 连接器设置，其中的请求头可能带凭据。',
      'Workspace list': '工作区列表',
      'Remote hosts': '远程主机',
      'Windows MCP versions': 'Windows MCP 版本',
      'Task board': '任务板',
      'Global instructions': '全局指令',
      'Plugin Market favorites': '插件市场收藏',
      'Version history': '版本历史',
      'Every upload is a version. Restoring one writes its configuration to this device; the current configuration is backed up first.':
        '每次上传都是这个 profile 的一个版本。回溯会把该版本的配置写回本机，并先备份当前配置。',
      'History comes from this device\'s own sync records; a version another device uploaded appears only after you check or download it.': '历史记录来自本机的同步记录；其他设备上传的版本要检查或下载之后才会出现。',
      'Refresh': '刷新',
      'Loading versions…': '正在读取版本…',
      'No versions yet.': '还没有任何版本。',
      'From day': '起始日期',
      'To day': '结束日期',
      'Filter': '筛选',
      'All versions': '全部版本',
      'Previous page': '上一页',
      'Next page': '下一页',
      'Page {page} · {count} per page': '第 {page} 页 · 每页 {count} 条',
      'No versions on this page.': '这一页没有版本。',
      'Versions from {from} to {to}': '显示 {from} 至 {to} 的版本',
      'Versions since {from}': '显示 {from} 起的版本',
      'Versions up to {to}': '显示截至 {to} 的版本',
      'No versions match this filter.': '没有符合筛选条件的版本。',
      'The start day is after the end day.': '起始日期晚于结束日期。',
      'Only the newest {count} versions were examined; older ones may match.':
        '只检查了最新的 {count} 个版本，更早的版本也可能符合。',
      'Restore': '回溯',
      'Restoring…': '正在回溯…',
      'Restore this version?': '回溯到这个版本？',
      'Version {hash} from {at}': '版本 {hash} · {at}',
      'The restore will write: {files}': '将会写入：{files}',
      'The restore will delete: {files}': '将会删除：{files}',
      'The restore would replace unsynced edits to: {files}': '回溯会覆盖本机未同步的修改：{files}',
      'The current configuration is backed up before anything is written.':
        '写入前会先备份当前配置。',
      'This device already matches that version.': '本机已经是这个版本，无需回溯。',
      'Restored the configuration from {at}.': '已回溯到 {at} 的配置。',
      'This version does not carry these files, so they were removed: {files}':
        '这个版本没有这些文件，已删除：{files}',
      'That version is no longer available.': '这个版本已经不可用。',
      'That version is not in the branch history yet; download the branch first.':
        '该版本还不在当前分支的历史里，请先下载分支。',
      'That version carries no configuration snapshot.': '这个版本没有配置快照。',
      'Plugin compatibility': '插件兼容性',
      'Compatible': '正常',
      'Conflict': '冲突',
      'Unknown': '未知',
      'Compatibility details': '兼容性详情',
      '{plugin} requires {requirement} {range}; this DSH is {version}.':
        '{plugin} 要求 {requirement} {range}，当前 DSH 为 {version}。',
      '{plugin} requires {requirement} {range}; this device is {platform}.':
        '{plugin} 要求 {requirement} {range}，当前设备为 {platform}。',
      'Not verifiable on this device: {plugins}': '本机无法校验：{plugins}',
      'This repository configuration has plugin conflicts with this DSH ({version}).':
        '仓库中的配置与本机 DSH（{version}）存在插件冲突。',
      'The plugin compatibility of this repository cannot be verified on this device.':
        '仓库配置的插件兼容性无法在本机校验。',
      'This version has plugin conflicts with this DSH ({version}).':
        '这个版本与本机 DSH（{version}）存在插件冲突。',
      'This version cannot be verified on this device.': '这个版本无法在本机校验插件兼容性。',
      'Restore anyway, accepting the risk': '仍要回溯并自行承担风险',
      'Force restore': '强制回溯',
      'View diff': '查看差异',
      'Changes in this version': '这个版本改了什么',
      'No changes in this version.': '这个版本没有改动。',
      '{count} file(s) changed': '{count} 个文件有改动',
      'Added': '新增',
      'Modified': '修改',
      'Deleted': '删除',
      'Binary file': '二进制文件',
      'This change is too large to show as a diff; the files are listed above.':
        '改动过大，不展示具体差异，只列出改动的文件。',
      'The diff is cut off; only the first part is shown.':
        '差异过长，只显示前面一部分。',
      'What the download would change': '下载将会带来的变化',
      '− is this device now; + is what the target carries.':
        '− 表示本机当前内容，+ 表示目标配置的内容。',
      'Plugin data is compared by digest and is not shown as a patch.':
        '插件数据按摘要比对，不逐行展示。',
      '{count} file(s) would change': '{count} 个文件将会改变',
      'Nothing would change.': '没有需要改变的内容。',
      'Download anyway': '仍然下载',
      'Repair plugin compatibility': '修复插件兼容性',
      'Recommended': '推荐',
      'Switch DSH to a compatible version': '切换 DSH 兼容版本',
      'DSH {version} accepts every plugin in this configuration. Switch DSH yourself; this page changes nothing until you do.': 'DSH {version} 兼容该配置中的全部插件。请自行切换 DSH；在此之前本页不会改动任何内容。',
      'Run this command to switch, then download again:': '运行以下命令切换后再重新下载：',
      'Use the updater of the DSH desktop app to install version {version}, then download again.': '请用 DSH 桌面应用的更新功能安装 {version} 版本，然后重新下载。',
      'Copy command': '复制命令',
      'Switch DSH myself': '我自行切换 DSH',
      'Change the plugins on this device': '调整本机的插件',
      'Choose an action': '请选择操作',
      'Keep it and exempt this DSH version (risky)': '保留并豁免当前 DSH 版本（有风险）',
      'An exemption makes DSH load a plugin that does not declare support for this version. It can crash DSH or lose data.': '豁免会让 DSH 加载未声明支持当前版本的插件，可能导致 DSH 崩溃或数据丢失。',
      'I accept the risk of the exemption': '我接受豁免的风险',
      'Every plugin needs an action before the changes can be applied.': '每个插件都需要选择操作后才能应用改动。',
      '{plugin} requires {requirements}; this DSH is {version}.': '{plugin} 要求 {requirements}；当前 DSH 为 {version}。',
      'Or change the plugins on this device': '或者调整本机的插件',
      'These changes only edit the copy applied to this device; the repository snapshot stays as it is.': '这些改动只作用于应用到本机的副本，仓库中的快照保持不变。',
      'Replace with {version}': '替换为 {version}',
      'Remove this plugin': '移除此插件',
      'No compatible version was found for this plugin.': '没有找到该插件的兼容版本。',
      'No automatic repair is available. Upgrade DSH, or update or remove these plugins on the device that uploaded the configuration. To apply it unchanged, cancel and use the force option, accepting the risk.': '没有可自动执行的修复。请升级 DSH，或在上传该配置的设备上更新或移除这些插件。若要原样应用，请取消并使用强制选项，自行承担风险。',
      'Apply selected changes': '应用所选改动',
      'Applying…': '正在应用…',
      'The repair options changed since they were shown. Review them again.': '修复选项在展示后已发生变化，请重新确认。',
      'The repair options changed. Start the download or restore again to see the current ones.': '修复选项已变化，请重新发起下载或回溯以查看最新选项。',
      'The repaired configuration could not be installed.': '修复后的配置安装失败。',
      'This device was rolled back to its previous configuration.': '已恢复本机之前的配置。',
      'The previous configuration was not restored automatically.': '未能自动恢复之前的配置。',
      'The installer still found incompatible plugins:': '安装器仍发现不兼容的插件：',
      'Install log': '安装日志',
      'Restore with repairs…': '回溯并修复…',
      'Review repairs…': '查看修复方案…',
      'Report a problem': '反馈问题',
      'Open an issue for this plugin on GitHub, with a few technical details filled in for you.': '在 GitHub 上为本插件提交 issue，并为你预填好一些技术细节。',
      'Report a problem…': '反馈问题…',
      'Report type': '反馈类型',
      'Bug': '缺陷',
      'Feature request': '功能建议',
      'Question': '疑问',
      'What happened?': '发生了什么？',
      'What would you like?': '你希望有什么功能？',
      'Your question': '你的问题',
      'Describe the feature you would like, and why it would help.': '描述你希望的功能，以及它能带来什么帮助。',
      'Ask your question here.': '在这里提出你的问题。',
      'What did you do, what happened, and what did you expect instead?': '你做了什么、发生了什么，以及你期望的结果是什么？',
      'Steps to reproduce': '重现步骤',
      'Expected behavior': '期望的行为',
      'Relevant log output': '相关日志',
      'Automatically collected environment information': '自动采集的环境信息',
      'Collected automatically from this device; you can review it and edit it before sending.': '由本设备自动采集；发送前可以查看并修改。',
      'Edit': '编辑',
      'Lock': '锁定',
      'Restore collected values': '恢复采集值',
      'Include environment information': '附带环境信息',
      'The environment section on GitHub will be left blank.': 'GitHub 上的环境信息一栏将会留空。',
      'Could not collect environment information.': '无法采集环境信息。',
      'I checked this report for credentials or other private information before submitting.': '提交前我已检查本报告不含凭据或其他隐私信息。',
      'Open on GitHub': '在 GitHub 上打开',
      'Copy report': '复制报告',
      'Copied.': '已复制。',
      'Please describe what happened.': '请描述发生了什么。',
      'Please confirm the report has no credentials before submitting.': '提交前请先勾选确认不含凭据。',
      'This report contains what looks like a credential and was not sent: {files}': '本报告中包含看起来像凭据的内容，未发送：{files}',
      'The report is long; it was shortened before opening GitHub, and the full text was copied to your clipboard so you can paste it there.': '报告过长，打开 GitHub 前已被缩短；完整内容已复制到剪贴板，可在那里粘贴。',
      'The browser blocked the new tab. Use this link instead:': '浏览器拦截了新标签页，请改用此链接：',
      'Could not determine this plugin\'s repository, so a report cannot be opened.': '无法确定本插件的仓库地址，因此无法打开反馈页面。',
      'Environment': '环境',
      'One branch per environment in the same repository: logical separation, not access control, so whoever can read the repository can read every environment.': '同一仓库里的一条独立分支：逻辑隔离，不是权限隔离，能读仓库的人也能读每个环境。',
      'Each environment keeps its own snapshots, history, rollback points, pending changes, and automatic-upload timer.': '每个环境各自拥有快照、历史、回滚点、待同步差异与自动上传计时。',
      'Current environment': '当前环境',
      'Select an environment…': '选择一个环境…',
      'None selected': '未选择',
      'Default': '默认',
      'Active': '当前',
      'Create environment': '创建环境',
      'Create an environment': '创建环境',
      'Each environment owns one branch in the same repository; the first upload creates it.': '每个环境在同一个仓库里占一条分支，第一次上传时创建。',
      'Environment name': '环境名称',
      'For example: Work': '例如：公司',
      'Branch (optional)': '分支名（可选）',
      'Leave empty to derive one from the name under env/.': '留空则按名称在 env/ 下自动生成。',
      'Creating…': '正在创建…',
      '{branch} is not a valid branch name.': '「{branch}」不是合法的分支名。',
      'The branch {branch} already exists or is already in use.': '分支「{branch}」已存在或已被占用。',
      'An environment with this name already exists.': '已有同名环境。',
      'Create': '创建',
      'About environments': '关于环境',
      'Names are free text (Chinese is fine) and unique on this device; when an environment is created you either name its branch or let one be derived, and that branch belongs to that environment only.': '名称可写中文、在本机唯一；创建时可以自己填分支名，也可以让插件按名称生成，一条分支只属于一个环境。',
      'Environments on the remote': '远端可加入的环境',
      'Find environments': '查找环境',
      '{ahead} version(s) to upload, {behind} version(s) to download': '待上传 {ahead} 个版本 · 待下载 {behind} 个版本',
      '↑ versions to upload · ↓ versions to download': '↑ 待上传的版本数 · ↓ 待下载的版本数',
      'Looking for environments…': '正在查找环境…',
      'Join': '加入',
      'Join {name}': '加入 {name}',
      'Already added': '已在本机',
      'This device already has an environment named {name}; rename it before joining.': '本机已有同名环境「{name}」，重命名后才能加入。',
      'Delete {name}': '删除 {name}',
      'Delete the remote environment {name}?': '删除远端环境 {name}？',
      'This environment is not on this device. Deleting it removes the branch {branch} and its snapshots from the remote; no device can join it afterwards.': '该环境不在本机。删除会从远端移除分支 {branch} 及其快照，之后任何设备都无法再加入它。',
      'Confirm deleting the remote branch': '确认删除远端分支',
      'Tick the confirmation before deleting the remote branch.': '请先勾选确认删除远端分支。',
      'Deleted the remote environment {name}.': '已删除远端环境 {name}。',
      'No environment was found on the remote.': '远端没有找到可加入的环境。',
      'A remote branch with no snapshot of this profile is not listed.': '没有本 profile 快照的分支不会列出。',
      'Rename environment': '重命名环境',
      'Rename': '重命名',
      'The display name only; the branch and its history stay as they are.': '只改显示名；分支与历史保持不变。',
      'Remove the environment {name} from this device?': '从本机删除环境 {name}？',
      'The remote branch {branch} is kept unless you delete it below. Anyone who can read the repository can still read its snapshots.': '远端分支 {branch} 默认保留，勾选下面的选项才会一起删除。能读取该仓库的人仍然可以读取它的快照。',
      'Also delete the remote branch': '同时删除远端分支',
      'Select an environment first.': '请先选择一个环境。',
      'Uploads and downloads apply to {name} ({branch}).': '上传与下载只作用于 {name}（{branch}）。',
     'Upload to {name}': '上传到 {name}',
      'Portable archive': '离线归档',
      'Remote sync': '远端同步',
      'Connection settings': '连接设置',
      'Hide connection settings': '收起连接设置',
      'View version history': '查看版本历史',
      'Hide version history': '收起版本历史',
      'Every upload is a version.': '每次上传都是一个版本。',
      'Export archive': '导出归档',
      'Exporting…': '正在导出…',
      'The archive belongs to another profile.': '这个归档属于另一个 profile。',
      'The archive carries credential-shaped values: {count}.': '归档里有 {count} 处形似凭据的内容。',
      'The archive path must name an existing .zip file.': '归档路径必须是已存在的 .zip 文件。',
      'The archive is damaged or was not written by this plugin.': '归档已损坏，或不是本插件导出的文件。',
      'Switch to {name}?': '切换到 {name}？',
      'Uploads and downloads would then act on it. You can also pick it later in the environment menu above.': '切换后上传与下载会作用于它；也可以稍后在上面的环境菜单里选中它。',
      'Switch to it': '切换过去',
      'Stay on the current environment': '留在当前环境',
      'Upload and switch': '上传并切换',
      'Switch without uploading': '不上传直接切换',
      'Versions of {name} ({branch}).': '{name}（{branch}）的版本历史。',
      'Create an environment to start syncing.': '先创建一个环境才能开始同步。',
      'Please name the environment.': '请填写环境名称。',
      'Created the environment {name}.': '已创建环境 {name}。',
      'Switched to {name}.': '已切换到 {name}。',
      'Removed the environment {name}.': '已删除环境 {name}。',
      'Renamed the environment to {name}.': '环境已重命名为 {name}。',
      'Joined {name}. Switch to it in the environment menu above.': '已加入 {name}，可在上面的环境菜单里切换过去。',
      'No environment is selected; create or choose one first.': '尚未选择环境，请先创建或选择。',
      'Default environment': '默认环境',
      'This device\'s configuration already has the same content as this archive.': '本机当前配置与这个归档内容相同，无需回溯。',
      'Nothing to roll back yet. Restore an archive first.': '还没有可回滚的内容，请先回溯一个归档。',
      'These files changed after that apply: {files}': '这些文件在那次应用之后又被改过：{files}',
      'The archive is larger than this plugin can read; sync it through git or WebDAV instead.': '归档超过本插件可读取的大小；请改用 git 或 WebDAV 同步。',
      'This device has no configuration files to export.': '本机没有可导出的配置文件。',
      'That archive is no longer in the archive folder.': '归档目录里已经没有这个归档。',
      'Exported {count} file(s) as {name}.': '已导出 {count} 个文件，保存为 {name}。',
      'The archive folder already holds this archive as {name}.': '归档目录里已有同样内容的归档：{name}。',
      '{name} is already in the archive folder.': '{name} 已经在归档目录里。',
      'Loaded the archive as {name}. Restore it from the list to apply it.': '已加载为 {name}。要应用它，请在版本历史里回溯。',
      'The archive folder is back to the default.': '归档目录已恢复为默认位置。',
      'The archive folder is now {path}.': '归档目录已设为 {path}。',
      'Changes in this archive': '这个归档的改动',
      'compared with {name}': '对比 {name}',
      'Restored the configuration from the archive {name}.': '已从归档 {name} 回溯配置。',
      'Rolling back now undoes those later changes too.': '现在回滚会连同这些后来的改动一起撤销。',
      'Roll back anyway': '仍然回滚',
      'A backup taken before the restore is kept at {path}.': '回溯前的备份保存在 {path}。',
      'Each .zip in the archive folder is one version of this device\'s configuration. It is kept apart from remote sync: exporting, loading and restoring never touch the repository or its history.': '归档目录里的每个 .zip 是本机配置的一个版本。它与远端同步互不影响：导出、加载和回溯都不会碰仓库及其版本历史。',
      'Archive folder': '归档目录',
      'Choose the archive folder': '选择归档目录',
      'Load a zip': '加载 zip',
      'Copies a .zip into the archive folder; nothing is applied.': '把 .zip 复制进归档目录，不会应用。',
      'Roll back the archive restore': '回滚归档回溯',
      'Undoes the archive restore from {at}.': '撤销 {at} 的归档回溯。',
      'Every export or loaded zip is a version.': '每次导出或加载的 zip 都是一个版本。',
      'Restoring an archive writes it to this device; the current configuration is backed up first and the archive rollback undoes it.': '回溯归档会把它写到本机；写入前先备份当前配置，可用归档回滚撤销。',
      'Not listed: {foreign} archive(s) of another profile, {corrupt} unreadable file(s).': '未列出：{foreign} 个属于其他 profile 的归档，{corrupt} 个无法读取的文件。',
      'Choose a zip to load': '选择要加载的 zip',
      'Up one level': '上一级',
      'Default folder': '默认目录',
      'Show hidden items': '显示隐藏项',
      'Use this folder': '使用这个目录',
      'Pick a .zip exported by this plugin; it is checked, then copied into the archive folder.': '选择本插件导出的 .zip；校验通过后复制进归档目录。',
    }

    const CSS = `
/* Section rhythm follows Settings > General: the page title and every group title sit
   outside, the attributes sit in one bordered card, one row per child. */
.dsh-sync { display: flex; flex-direction: column; gap: 0; padding: 8px 0; color: var(--dsw-alias-label-primary); }
.dsh-sync__page { display: flex; flex-direction: column; gap: 8px; }
.dsh-sync__page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.dsh-sync__page-title { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; }
.dsh-sync__title-row { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
/* The repository link is a quiet companion to the title: secondary until
   hovered, and never underlined like body text. */
.dsh-sync__icon-button--link { color: var(--dsw-alias-label-secondary); text-decoration: none; }
@media (hover: hover) { .dsh-sync__icon-button--link:hover { color: var(--dsw-alias-label-primary); } }
.dsh-sync__page-hint { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
.dsh-sync__group-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 28px 0 10px; min-width: 0; }
.dsh-sync__group-title { margin: 0; font-size: 13px; line-height: 22px; font-weight: 500; display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.dsh-sync__card { min-width: 0; padding: 0 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1)); border-radius: var(--dsw-radius-xl, 16px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); display: flex; flex-direction: column; }
.dsh-sync__card > * { padding: 16px 0; }
.dsh-sync__card > * + * { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-sync__hint { font-size: 12px; color: var(--dsw-alias-label-tertiary); margin: 0; line-height: 18px; }
.dsh-sync__row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dsh-sync__row--between { justify-content: space-between; }
/* A description and its control share one row; the text yields before the control wraps. */
.dsh-sync__row--between > .dsh-sync__hint:first-child,
.dsh-sync__row--between > .dsh-sync__label:first-child { flex: 1 1 0; min-width: 0; }
.dsh-sync__stack { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
/* A row of fields keeps its buttons on the input baseline, not the label top. */
.dsh-sync__row:has(> .dsh-sync__field) { align-items: flex-end; }
.dsh-sync__field { display: flex; flex-direction: column; gap: 4px; flex: 1 1 200px; min-width: 160px; }
.dsh-sync__field--day { flex: 0 1 160px; min-width: 140px; }
.dsh-sync__label { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
.dsh-sync__value { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-secondary); }
.dsh-sync__input, .dsh-sync__select { box-sizing: border-box; height: 36px; border-radius: var(--dsw-radius-md, 8px); border: 0.5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2)); color: inherit; padding: 0 12px; font-size: 14px; line-height: 22px; font-family: inherit; }
.dsh-sync__textarea { border-radius: var(--dsw-radius-md, 8px); border: 0.5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-2)); color: inherit; padding: 10px 12px; font-size: 14px; line-height: 22px; font-family: inherit; resize: vertical; width: 100%; box-sizing: border-box; }
.dsh-sync__textarea:read-only { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); }
.dsh-sync__switch { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; line-height: 22px; cursor: pointer; }
.dsh-sync__button { flex: none; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; height: 36px; padding: 0 16px; border-radius: var(--dsw-radius-md, 8px); border: 0.5px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 14px; line-height: 1; cursor: pointer; transition: background var(--ds-transition-duration-fast, 0.1s) ease; }
.dsh-sync__button--secondary { background: var(--dsw-alias-bg-layer-2); }
@media (hover: hover) { .dsh-sync__button--secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); } }
.dsh-sync__button--secondary:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2)); }
.dsh-sync__button--primary { font-weight: 500; border-color: transparent; background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
@media (hover: hover) { .dsh-sync__button--primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); } }
.dsh-sync__button--primary:active:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
.dsh-sync__button:disabled { opacity: 0.4; cursor: not-allowed; }
.dsh-sync__chip { flex: none; font-size: 12px; line-height: 18px; border-radius: 999px; padding: 1px 9px; border: 0.5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.dsh-sync__help-anchor { position: relative; display: inline-flex; align-items: center; }
.dsh-sync__help { box-sizing: border-box; width: 16px; height: 16px; padding: 0; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: 50%; background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: 11px; line-height: 15px; text-align: center; cursor: help; }
@media (hover: hover) { .dsh-sync__help:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-tertiary); } }
.dsh-sync__help:focus-visible { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-tertiary); outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
/* The same bubble serves hover and click: CSS opens it while the anchor is
   hovered, the button pins it open (data-open) without changing any style. */
.dsh-sync__tooltip { position: absolute; top: calc(100% + 8px); left: -6px; z-index: 40; display: none; box-sizing: border-box; width: max-content; max-width: min(340px, calc(100vw - 64px)); padding: 8px 10px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-tooltip-bg); color: var(--dsw-alias-tooltip-label); font-size: 13px; line-height: 20px; text-align: left; pointer-events: none; animation: dsh-sync-tooltip-in 150ms ease; }
.dsh-sync__tooltip p { margin: 0; }
.dsh-sync__tooltip p + p { margin-top: 4px; }
.dsh-sync__help-anchor:hover .dsh-sync__tooltip, .dsh-sync__tooltip[data-open='true'] { display: block; }
.dsh-sync__tooltip[data-open='true'] { pointer-events: auto; }
@keyframes dsh-sync-tooltip-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .dsh-sync__tooltip { animation: none; } }
.dsh-sync__chip--ok { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
.dsh-sync__chip--conflict { color: var(--dsw-alias-state-error-primary); border-color: var(--dsw-alias-state-error-primary); }
.dsh-sync__chip--unknown { color: var(--dsw-alias-label-secondary); }
.dsh-sync__ok { color: var(--dsw-alias-state-success-primary); }
.dsh-sync__warn { color: var(--dsw-alias-state-warn-primary); }
.dsh-sync__error { color: var(--dsw-alias-state-error-primary); }
.dsh-sync__list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.dsh-sync__item { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.dsh-sync__item > .dsh-sync__button { flex: 0 0 auto; white-space: nowrap; }
/* A refused row keeps the reason under its own name instead of pushing the
   message to the status card at the bottom of the page. */
.dsh-sync__item--stacked { flex-direction: column; align-items: stretch; gap: 2px; }
.dsh-sync__item-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
/* The three row states are one family of glyphs: same 28px box, no frame. The
   plus is the only one that is a button, so it carries its affordance in the
   hover and focus states instead of a border that would single it out. */
.dsh-sync__icon-button { flex: none; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; cursor: pointer; transition: background var(--ds-transition-duration-fast, 0.1s) ease; }
@media (hover: hover) { .dsh-sync__icon-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); } }
.dsh-sync__icon-button:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2)); }
.dsh-sync__icon-button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.dsh-sync__icon-button:disabled { opacity: 0.4; cursor: not-allowed; }
/* The state glyph and the delete glyph form one cluster at the right edge: the
   first says what the row means, the second is the one action every row has. */
.dsh-sync__item-actions { flex: none; display: inline-flex; align-items: center; gap: 2px; }
.dsh-sync__icon-button--danger { color: var(--dsw-alias-label-secondary); }
@media (hover: hover) { .dsh-sync__icon-button--danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); } }
.dsh-sync__mark { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; }
.dsh-sync__mark--ok { color: var(--dsw-alias-state-success-primary); }
.dsh-sync__mark--blocked { color: var(--dsw-alias-state-error-primary); cursor: help; }
/* A section's state as one glyph beside its title: green check when set up,
   a muted dashed ring while it still needs a connection. */
.dsh-sync__state { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; color: var(--dsw-alias-label-secondary); }
.dsh-sync__state--ok { color: var(--dsw-alias-state-success-primary); }
/* Framed icon actions sit beside inputs and text buttons, so they share their
   36px height, radius and fill; the primary one carries the primary fill. */
.dsh-sync__icon-button--boxed { width: 36px; height: 36px; border-radius: var(--dsw-radius-md, 8px); border: 0.5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.dsh-sync__icon-button--boxed[aria-expanded='true'] { border-color: var(--dsw-alias-border-l3); background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2)); }
.dsh-sync__icon-button--primary { border-color: transparent; background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
@media (hover: hover) { .dsh-sync__icon-button--primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); } }
.dsh-sync__icon-button--primary:active:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
/* The tooltip names an icon action. It waits a moment so a pointer passing
   over a row does not flash every label, and it opens over a disabled button
   too: the anchor still sees the hover even though the button ignores it. */
.dsh-sync__tip { position: relative; flex: none; display: inline-flex; }
.dsh-sync__tip-text { position: absolute; top: calc(100% + 6px); left: 50%; z-index: 40; display: none; flex-direction: column; gap: 2px; box-sizing: border-box; width: max-content; max-width: min(280px, calc(100vw - 64px)); padding: 6px 8px; border-radius: var(--dsw-radius-sm, 8px); background: var(--dsw-alias-tooltip-bg); color: var(--dsw-alias-tooltip-label); font-size: 12px; font-weight: 400; line-height: 18px; text-align: left; white-space: normal; pointer-events: none; transform: translateX(calc(-50% + var(--dsh-tip-shift, 0px))); animation: dsh-sync-tip-in 120ms ease 300ms both; }
.dsh-sync__tip--end .dsh-sync__tip-text { left: auto; right: 0; transform: translateX(var(--dsh-tip-shift, 0px)); }
/* Set by placeTip when the space below is clipped: open above the anchor. */
.dsh-sync__tip[data-tip-flip='true'] .dsh-sync__tip-text { top: auto; bottom: calc(100% + 6px); }
@media (hover: hover) { .dsh-sync__tip:hover .dsh-sync__tip-text { display: flex; } }
.dsh-sync__tip:has(> :focus-visible) .dsh-sync__tip-text { display: flex; animation-delay: 0ms; }
.dsh-sync__tip-hint { opacity: 0.8; overflow-wrap: anywhere; }
@keyframes dsh-sync-tip-in { from { opacity: 0; } to { opacity: 1; } }
/* Separates the actions that sync from the one that undoes a download. */
.dsh-sync__divider { flex: none; align-self: stretch; width: 0.5px; margin: 6px 4px; background: var(--dsw-alias-border-l2); }
.dsh-sync__spin { animation: dsh-sync-spin 0.9s linear infinite; }
@keyframes dsh-sync-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dsh-sync__tip-text, .dsh-sync__spin { animation: none; } }
.dsh-sync__path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.dsh-sync__confirm { border: 1px solid var(--dsw-alias-state-warn-primary); border-radius: var(--dsw-radius-sm, 8px); padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.dsh-sync__details { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-sync__details > .dsh-sync__summary { display: flex; align-items: center; gap: 6px; list-style: none; }
.dsh-sync__summary::-webkit-details-marker { display: none; }
.dsh-sync__summary::before { content: '▸'; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); transition: transform 0.15s ease; }
.dsh-sync__details[open] > .dsh-sync__summary::before { transform: rotate(90deg); }
.dsh-sync__summary-text { flex: 1 1 auto; min-width: 0; }
.dsh-sync__delta { display: inline-flex; align-items: center; gap: 6px; margin-left: 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dsh-sync__details pre { white-space: pre-wrap; word-break: break-word; margin: 6px 0 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.dsh-sync__overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 50; background: var(--dsw-alias-bg-mask, color-mix(in srgb, var(--dsw-alias-label-primary) 40%, transparent)); }
.dsh-sync__dialog { width: min(560px, 94vw); max-height: 72vh; overflow: auto; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.dsh-sync__dialog--wide { width: min(880px, 96vw); }
/* A dialog stacks its fields, so the row's 200px flex basis must not become a height. */
.dsh-sync__dialog .dsh-sync__field { flex: 0 0 auto; }
.dsh-sync__diff { margin: 0; max-height: 52vh; overflow: auto; white-space: pre; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.5; }
.dsh-sync__diff-add { color: var(--dsw-alias-state-success-primary); }
.dsh-sync__diff-del { color: var(--dsw-alias-state-error-primary); }
.dsh-sync__diff-hunk { color: var(--dsw-alias-label-secondary); }
.dsh-sync__diff-meta { color: var(--dsw-alias-label-secondary); }
.dsh-sync__crumbs { display: flex; flex-wrap: wrap; gap: 6px; }
.dsh-sync__crumb { font-size: 12px; border: none; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; padding: 0; font-family: inherit; }
@media (hover: hover) { .dsh-sync__crumb:hover { color: var(--dsw-alias-label-primary); } }
.dsh-sync__entry { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 8px; border-radius: 8px; font-size: 13px; cursor: pointer; border: none; background: transparent; color: inherit; width: 100%; text-align: left; font-family: inherit; }
@media (hover: hover) { .dsh-sync__entry:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); } }
`

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          ctx.locale.register(NAMESPACE, { en: EN, zh: ZH })
        } catch {
          // A missing or already-registered dictionary falls back to source text.
        }
        const t = ctx.locale.bind(NAMESPACE)

        /** Warning identifiers the host reports, mapped to the text the page shows. */
        const WARNING_TEXT = {
          credentials: 'This path usually holds credentials. Anyone who can read the repository can read it, and git history keeps it even after a later deletion.',
          sessions: 'This path can be very large. The repository grows with it and every upload reads it again.',
          generated: 'This path holds data a plugin rebuilds automatically; restoring it can bring back stale state.',
          connector: 'This path holds MCP connector settings, including request headers that may carry credentials.',
        }

        /** Recommended entries, mapped to their localized name. */
        const KNOWN_LABEL = {
          workspace: 'Workspace list',
          ssh: 'Remote hosts',
          windowsMcp: 'Windows MCP versions',
          taskBoard: 'Task board',
          agents: 'Global instructions',
          marketFavorites: 'Plugin Market favorites',
        }

        /** Human-readable size for the data list. */
        const formatBytes = (bytes) => {
          const value = Number(bytes ?? 0)
          if (!Number.isFinite(value) || value <= 0) return '0 B'
          const units = ['B', 'KB', 'MB', 'GB']
          let size = value
          let index = 0
          while (size >= 1024 && index < units.length - 1) {
            size /= 1024
            index += 1
          }
          return size >= 10 || index === 0 ? `${Math.round(size)} ${units[index]}` : `${size.toFixed(1)} ${units[index]}`
        }
        const format = (key, values) => {
          const template = t(key)
          return String(template).replace(/\{(\w+)\}/g, (_match, name) => String(values?.[name] ?? ''))
        }

        /** Local, human-readable stamp for a recorded instant. */
        const formatTime = (iso) => {
          if (!iso) return '—'
          try {
            return new Date(iso).toLocaleString()
          } catch {
            return String(iso)
          }
        }

        /**
         * The reader-facing name of one environment.
         *
         * The inherited channel has no stored name on purpose: it is whatever
         * the profile synced before environments existed, so the page calls it
         * the default one instead of inventing a name into the state file.
         */
        const environmentLabel = (environment) => {
          const name = String(environment?.name ?? '').trim()
          return name === '' ? t('Default') : name
        }

        /**
         * The reader-facing reason an environment action was refused.
         *
         * The engine answers in English because it is also a library; the three
         * environment refusals a reader can hit on purpose are worded here so a
         * Chinese page never answers in English. Everything else keeps the
         * engine's own message, which carries details this page cannot know.
         */
        const refusalText = (result) => {
          if (result?.blocked === 'invalid-branch') {
            return format(t('{branch} is not a valid branch name.'), { branch: String(result.branch ?? '') })
          }
          if (result?.blocked === 'branch-conflict') {
            return format(t('The branch {branch} already exists or is already in use.'), { branch: String(result.branch ?? '') })
          }
          if (result?.blocked === 'name-conflict') {
            return t('An environment with this name already exists.')
          }
          return String(result?.message ?? '')
        }

        /**
         * The three states of a discovered environment row, drawn instead of
         * spelled: a plus joins, a check marks the channel this device already
         * has, and a crossed circle refuses. Words repeated on every row pushed
         * the branch name out of the way, and the reason a row cannot be joined
         * belongs in the hover title anyway.
         */
        const rowIcon = (kind) => {
          const stroke = {
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }
          const svg = (children) => h(
            'svg',
            { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false' },
            children,
          )
         if (kind === 'join') return svg(h('path', { d: 'M8 3.5v9M3.5 8h9', ...stroke }))
         if (kind === 'joined') return svg(h('path', { d: 'M3.6 8.4l3 3 5.8-6.4', ...stroke }))
          if (kind === 'delete') {
            return svg([
              h('path', { key: 'lid', d: 'M2.8 4.8h10.4', ...stroke }),
              h('path', { key: 'handle', d: 'M6.3 4.8V3.3h3.4v1.5', ...stroke }),
              h('path', { key: 'body', d: 'M4.6 4.8l.7 8.3h5.4l.7-8.3', ...stroke }),
              h('path', { key: 'ribs', d: 'M6.9 7.2v3.6M9.1 7.2v3.6', ...stroke }),
            ])
          }
          return svg([
            h('circle', { key: 'ring', cx: 8, cy: 8, r: 5.8, ...stroke }),
            h('path', { key: 'slash', d: 'M4.2 4.2l7.6 7.6', ...stroke }),
          ])
        }

        /**
         * Glyphs for the page's direct actions, drawn on a 24-unit grid in the
         * shapes people already read without a label: clouds with arrows for
         * upload and download, a magnifier for checking, a curved arrow for undo.
         */
        const ACTION_PATHS = Object.freeze({
          check: ['M16.2 16.2l4.3 4.3', { circle: [10.8, 10.8, 6.3] }],
          upload: ['M7 18.5H6.5A4 4 0 0 1 5.9 10.54A6 6 0 0 1 17.6 9.1A4.7 4.7 0 0 1 17.5 18.5H17', 'M12 20.5v-8.5', 'M8.8 15.2L12 12l3.2 3.2'],
          download: ['M7 18.5H6.5A4 4 0 0 1 5.9 10.54A6 6 0 0 1 17.6 9.1A4.7 4.7 0 0 1 17.5 18.5H17', 'M12 12v8.5', 'M8.8 17.3L12 20.5l3.2-3.2'],
          rollback: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
          settings: ['M4 6h9', 'M17 6h3', 'M4 12h3', 'M11 12h9', 'M4 18h11', 'M19 18h1', { circle: [15, 6, 2] }, { circle: [9, 12, 2] }, { circle: [17, 18, 2] }],
          rename: ['M15.5 4.5l4 4L8 20H4v-4z', 'M13.5 6.5l4 4'],
          create: ['M12 5v14', 'M5 12h14'],
          refresh: ['M20 12a8 8 0 1 1-2.34-5.66', 'M20 4v5h-5'],
          diff: ['M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z', 'M14 3v4h4', 'M12 9.5v5', 'M9.5 12h5', 'M9.5 17h5'],
          restore: ['M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5', 'M3.5 4v4.5H8', 'M12 7.5V12l3 2'],
          previous: ['M15 18l-6-6 6-6'],
          next: ['M9 6l6 6-6 6'],
          export: ['M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4', 'M12 15V4', 'M7.5 8.5L12 4l4.5 4.5'],
          preview: ['M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', { circle: [12, 12, 2.8] }],
          load: ['M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z', 'M12 16.5v-6', 'M9.3 13.2L12 10.5l2.7 2.7'],
          browse: ['M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z'],
          filter: ['M4 5h16l-6 7.5V19l-4-2v-4.5z'],
          clear: ['M4 5h16l-6 7.5V19l-4-2v-4.5z', 'M17 15l4 4', 'M21 15l-4 4'],
          busy: ['M12 3a9 9 0 1 0 9 9'],
          ok: ['M8 12.3l2.7 2.7L16.2 9.5', { circle: [12, 12, 8.5] }],
          unset: ['M12 3.5a8.5 8.5 0 0 1 0 17a8.5 8.5 0 0 1 0-17', 'M8.5 12h7'],
        })

        /** One action glyph; the busy glyph turns while its action runs. */
        const actionIcon = (kind, size) => {
          const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }
          const parts = (ACTION_PATHS[kind] ?? ACTION_PATHS.create).map((part, index) => (
            typeof part === 'string'
              ? h('path', { key: 'p' + index, d: part, ...stroke })
              : h('circle', { key: 'c' + index, cx: part.circle[0], cy: part.circle[1], r: part.circle[2], ...stroke })
          ))
          return h(
            'svg',
            {
              viewBox: '0 0 24 24',
              width: size,
              height: size,
              'aria-hidden': 'true',
              focusable: 'false',
              className: kind === 'busy' ? 'dsh-sync__spin' : undefined,
            },
            parts,
          )
        }

        /**
         * Keep one tooltip inside the area that clips it.
         *
         * The settings panel scrolls, so a tooltip that hangs below a button at
         * the bottom edge, or past its left or right side, is cut off. Before it
         * shows, this measures the nearest clipping ancestor (or the window):
         * the tooltip opens above the anchor when there is no room below, and
         * slides sideways by the overflow. The values live on the anchor as a
         * data attribute and a CSS variable, so CSS still decides when it shows.
         *
         * @param {HTMLElement} anchor
         */
        const placeTip = (anchor) => {
          const tip = anchor?.querySelector?.(':scope > .dsh-sync__tip-text')
          if (!tip) return
          anchor.removeAttribute('data-tip-flip')
          anchor.style.removeProperty('--dsh-tip-shift')
          const view = anchor.ownerDocument?.defaultView
          if (!view) return
          let bounds = { top: 0, left: 0, right: view.innerWidth, bottom: view.innerHeight }
          for (let node = anchor.parentElement; node; node = node.parentElement) {
            const style = view.getComputedStyle(node)
            if (/(auto|scroll|hidden|clip)/.test(style.overflowY + ' ' + style.overflowX)) {
              const box = node.getBoundingClientRect()
              bounds = {
                top: Math.max(bounds.top, box.top),
                left: Math.max(bounds.left, box.left),
                right: Math.min(bounds.right, box.right),
                bottom: Math.min(bounds.bottom, box.bottom),
              }
              break
            }
          }
          // Measure the tooltip while it is laid out but not painted.
          const previous = tip.style.cssText
          tip.style.display = 'flex'
          tip.style.visibility = 'hidden'
          tip.style.animation = 'none'
          const own = anchor.getBoundingClientRect()
          const box = tip.getBoundingClientRect()
          tip.style.cssText = previous
          const margin = 8
          if (box.bottom > bounds.bottom - margin && own.top - box.height - 6 >= bounds.top + margin) {
            anchor.setAttribute('data-tip-flip', 'true')
          }
          let shift = 0
          if (box.right > bounds.right - margin) shift = bounds.right - margin - box.right
          if (box.left + shift < bounds.left + margin) shift = bounds.left + margin - box.left
          if (shift !== 0) anchor.style.setProperty('--dsh-tip-shift', Math.round(shift) + 'px')
        }

        /** Re-place a tooltip each time it is about to open, by pointer or by keyboard. */
        const tipEvents = {
          onPointerEnter: (event) => placeTip(event.currentTarget),
          onFocus: (event) => placeTip(event.currentTarget),
        }

        /**
         * An action drawn as an icon, named in a tooltip.
         *
         * The label is the button's accessible name, so a screen reader and the UI
         * tests read the same words the tooltip shows. The tooltip opens on hover
         * and on keyboard focus, and also over a disabled button, which is when a
         * person most wants to know what the control would do. `plain` is the
         * unframed glyph used inside list rows; the default is framed like a
         * secondary button.
         *
         * @param {{ icon?: string, glyph?: any, label: string, hint?: string, onClick: () => void,
         *   disabled?: boolean, busy?: boolean, tone?: 'primary', plain?: boolean, danger?: boolean,
         *   align?: 'end', expanded?: boolean }} action
         */
        const iconAction = (action) => {
          const classes = ['dsh-sync__icon-button']
          if (action.plain !== true) classes.push('dsh-sync__icon-button--boxed')
          if (action.tone === 'primary') classes.push('dsh-sync__icon-button--primary')
          if (action.danger === true) classes.push('dsh-sync__icon-button--danger')
          const size = action.plain === true ? 16 : 18
          return h(
            'span',
            { className: action.align === 'end' ? 'dsh-sync__tip dsh-sync__tip--end' : 'dsh-sync__tip', ...tipEvents },
            h(
              'button',
              {
                className: classes.join(' '),
                type: 'button',
                'aria-label': action.label,
                'aria-description': action.hint,
                'aria-busy': action.busy === true ? 'true' : undefined,
                'aria-expanded': action.expanded,
                disabled: action.disabled === true,
                onClick: action.onClick,
              },
              action.busy === true ? actionIcon('busy', size) : (action.glyph ?? actionIcon(action.icon, size)),
            ),
            h(
              'span',
              { className: 'dsh-sync__tip-text', 'aria-hidden': 'true' },
              action.label,
              action.hint ? h('span', { className: 'dsh-sync__tip-hint' }, action.hint) : null,
            ),
          )
        }

        /**
         * A state shown as a glyph, named in the same tooltip the icon actions use.
         * It is an image rather than a control, so the name is its accessible label.
         *
         * @param {{ ok: boolean, label: string }} state
         */
        const stateMark = (state) => h(
          'span',
          { className: 'dsh-sync__tip dsh-sync__tip--end', ...tipEvents },
          h(
            'span',
            {
              className: state.ok ? 'dsh-sync__state dsh-sync__state--ok' : 'dsh-sync__state',
              role: 'img',
              'aria-label': state.label,
            },
            actionIcon(state.ok ? 'ok' : 'unset', 18),
          ),
          h('span', { className: 'dsh-sync__tip-text', 'aria-hidden': 'true' }, state.label),
        )

        /**
         * The GitHub mark (Octicons `mark-github`), filled so it reads as the
         * brand everyone recognises rather than another outlined glyph.
         */
        const githubMark = () => h(
          'svg',
          { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false' },
          h('path', {
            fill: 'currentColor',
            d: 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z',
          }),
        )

        /**
         * A link to this plugin's repository beside the page title. It opens a new
         * tab, without handing the opener to the page it loads.
         */
        const repositoryLink = () => h(
          'span',
          { className: 'dsh-sync__tip', ...tipEvents },
          h(
            'a',
            {
              className: 'dsh-sync__icon-button dsh-sync__icon-button--link',
              href: REPOSITORY_URL,
              target: '_blank',
              rel: 'noopener noreferrer',
              'aria-label': t('Open the GitHub repository'),
            },
            githubMark(),
          ),
          h('span', { className: 'dsh-sync__tip-text', 'aria-hidden': 'true' }, t('Open the GitHub repository')),
        )

        /** Verdicts the version filter offers, in the order the list shows them. */
        const VERSION_STATUSES = Object.freeze(['ok', 'conflict', 'unknown'])

        /** The version filter that hides nothing: both days open, every verdict. */
        const EMPTY_FILTER = Object.freeze({ from: '', to: '', compatibility: [] })

        /** Versions one history page shows. */
        const VERSION_PAGE_SIZE = 5

        /** Whether a filter narrows nothing at all. */
        const isEmptyFilter = (filter) =>
          filter.from === '' && filter.to === '' && filter.compatibility.length === 0

        /** How many characters of a commit message the status row shows inline. */
        const HEAD_MESSAGE_LIMIT = 48

        /**
         * A branch head as `<hash> <message>`, with the message shortened so one
         * long subject cannot push the status row wide. The hash stays intact and
         * the caller puts the untouched value in the element title, which the
         * browser shows on hover.
         */
        const headLabel = (head) => {
          const value = String(head ?? '')
          if (value.length === 0) return { text: '', full: '', truncated: false }
          const split = value.indexOf(' ')
          if (split === -1) return { text: value, full: value, truncated: false }
          const message = value.slice(split + 1)
          if (message.length <= HEAD_MESSAGE_LIMIT) return { text: value, full: value, truncated: false }
          return {
            text: value.slice(0, split) + ' ' + message.slice(0, HEAD_MESSAGE_LIMIT - 1).trimEnd() + '…',
            full: value,
            truncated: true,
          }
        }

        /**
         * The colour class for one line of a unified patch.
         *
         * The patch is generated with fixed `a/` and `b/` prefixes, so a
         * `---` or `+++` header is told apart from a removed or added line that
         * happens to begin with dashes.
         */
        const diffLineClass = (line) => {
          if (line.startsWith('@@')) return 'dsh-sync__diff-hunk'
          if (line.startsWith('diff --git ') || line.startsWith('index ')) return 'dsh-sync__diff-meta'
          if (line.startsWith('new file ') || line.startsWith('deleted file ') || line.startsWith('Binary files ')) {
            return 'dsh-sync__diff-meta'
          }
          if (line.startsWith('--- a/') || line.startsWith('--- /dev/null')) return 'dsh-sync__diff-meta'
          if (line.startsWith('+++ b/') || line.startsWith('+++ /dev/null')) return 'dsh-sync__diff-meta'
          if (line.startsWith('+')) return 'dsh-sync__diff-add'
          if (line.startsWith('-')) return 'dsh-sync__diff-del'
          return undefined
        }

        /** The word one changed file carries in a version's diff. */
        const diffStatusLabel = (status) => {
          if (status === 'added') return t('Added')
          if (status === 'deleted') return t('Deleted')
          return t('Modified')
        }

        /** The coloured lines of one unified patch. */
        const patchLines = (patch) =>
          patch.split('\n').map((line, index) =>
            h('span', { key: index, className: diffLineClass(line) }, line + '\n'),
          )

        /**
         * The difference one apply would write, closed until it is asked for.
         *
         * Two disclosures: the summary opens to the files it would touch, and each
         * file opens to its own patch. Both start closed, so a lockfile rewrite
         * never floods the page or a confirmation dialog before it is asked for.
         *
         * @param {{ files?: any[], data?: any[], truncated?: boolean }} [changeSet]
         * @param {string} empty - what to say when nothing would change.
         */
        const renderChangeSet = (changeSet, empty) => {
          const files = changeSet?.files ?? []
          const data = changeSet?.data ?? []
          if (files.length === 0 && data.length === 0) return h('p', { className: 'dsh-sync__hint' }, empty)
          const name = (row) => row.path + (row.kind === 'directory' ? '/' : '')
          return h(
            'details',
            { className: 'dsh-sync__details' },
            h('summary', null, format(t('{count} file(s) would change'), { count: files.length + data.length })),
            data.length > 0
              ? h(
                  'ul',
                  { className: 'dsh-sync__list', style: { marginTop: 6 } },
                  data.map((row) =>
                    h(
                      'li',
                      { className: 'dsh-sync__item', key: 'data:' + row.path },
                      h('span', { className: 'dsh-sync__path', style: { overflowWrap: 'anywhere' } }, name(row)),
                      h('span', { className: 'dsh-sync__chip' }, diffStatusLabel(row.status)),
                    ),
                  ),
                )
              : null,
            data.length > 0
              ? h(
                  'p',
                  { className: 'dsh-sync__hint', style: { marginTop: 6 } },
                  t('Plugin data is compared by digest and is not shown as a patch.'),
                )
              : null,
            files.length > 0
              ? h(
                  'ul',
                  { className: 'dsh-sync__list', style: { marginTop: 6 } },
                  files.map((file) => {
                    // Inline-flex keeps the disclosure marker on the same line as
                    // the name instead of leaving it alone above a flex row.
                    const head = h(
                      'span',
                      { className: 'dsh-sync__row', style: { display: 'inline-flex' } },
                      h('span', { className: 'dsh-sync__path', style: { overflowWrap: 'anywhere' } }, file.path),
                      file.binary
                        ? h('span', { className: 'dsh-sync__hint' }, t('Binary file'))
                        : h(
                            'span',
                            { className: 'dsh-sync__hint' },
                            '+' + String(file.additions ?? 0) + ' −' + String(file.deletions ?? 0),
                          ),
                      h('span', { className: 'dsh-sync__chip' }, diffStatusLabel(file.status)),
                    )
                    const patch = String(file.patch ?? '')
                    // A binary file, or one whose patch the caps dropped, has
                    // nothing to disclose: its row stays a plain line.
                    if (patch.length === 0) return h('li', { className: 'dsh-sync__item', key: file.path }, head)
                    return h(
                      'li',
                      { key: file.path },
                      h(
                        'details',
                        null,
                        h('summary', null, head),
                        h(
                          'p',
                          { className: 'dsh-sync__hint', style: { marginTop: 6 } },
                          t('− is this device now; + is what the target carries.'),
                        ),
                        h('pre', { className: 'dsh-sync__diff' }, patchLines(patch)),
                      ),
                    )
                  }),
                )
              : null,
            changeSet?.truncated === true
              ? h(
                  'p',
                  { className: 'dsh-sync__hint dsh-sync__warn', style: { marginTop: 6 } },
                  t('This change is too large to show as a diff; the files are listed above.'),
                )
              : null,
          )
        }

        /** The status word shown for a version's plugin compatibility. */
        const compatibilityLabel = (status) => {
          if (status === 'conflict') return t('Conflict')
          if (status === 'ok') return t('Compatible')
          return t('Unknown')
        }

        /** The chip class for that status, spelled out so the stylesheet stays static. */
        const compatibilityClass = (status) => {
          if (status === 'conflict') return 'dsh-sync__chip dsh-sync__chip--conflict'
          if (status === 'ok') return 'dsh-sync__chip dsh-sync__chip--ok'
          return 'dsh-sync__chip dsh-sync__chip--unknown'
        }

        /** One unmet requirement, in the reader's language. */
        const compatibilityReasonLine = (reason) => {
          const values = {
            plugin: `${reason?.plugin ?? ''}@${reason?.version ?? ''}`,
            requirement: reason?.requirement ?? '',
            range: reason?.range ?? '',
            version: reason?.runtimeVersion ?? '',
            platform: reason?.platform ?? '',
          }
          if (reason?.kind === 'platform') {
            return format(t('{plugin} requires {requirement} {range}; this device is {platform}.'), values)
          }
          if (reason?.kind === 'version') {
            return format(t('{plugin} requires {requirement} {range}; this DSH is {version}.'), values)
          }
          return String(reason?.detail ?? '')
        }

        /** The expandable evidence behind a conflict or an unverifiable verdict. */
        const compatibilityDetails = (compatibility) => {
          if (!compatibility || compatibility.status === 'ok') return null
          const reasons = (compatibility.reasons ?? []).map(compatibilityReasonLine)
          const unresolved = compatibility.unresolved ?? []
          if (reasons.length === 0 && unresolved.length === 0) return null
          return h(
            'details',
            { className: 'dsh-sync__details' },
            h('summary', null, t('Compatibility details')),
            reasons.length > 0 ? h('pre', null, reasons.join('\n')) : null,
            unresolved.length > 0
              ? h('pre', null, format(t('Not verifiable on this device: {plugins}'), { plugins: unresolved.join(', ') }))
              : null,
          )
        }

        /**
         * Whether a compatibility repair offers anything this page can carry
         * out. A DSH version switch is only guidance: the person switches DSH
         * themselves, so it never counts as an executable repair.
         */
        const repairExecutable = (repair) =>
          (repair?.packages ?? []).some((entry) => (entry?.choices ?? []).length > 0)

        /** One selectable repair choice, encoded as the value of its option. */
        const repairChoiceValue = (choice) =>
          choice?.action === 'replace'
            ? `replace:${choice.version ?? ''}`
            : choice?.action === 'remove' || choice?.action === 'exempt' ? choice.action : ''

        /**
         * The choice each package starts on: a compatible replacement when
         * there is one, else removal, else nothing. An exemption accepts a
         * risk, so it is never picked for the person.
         */
        const repairDefaults = (repair) =>
          Object.fromEntries((repair?.packages ?? []).map((entry) => {
            const choices = entry?.choices ?? []
            const pick = choices.find((choice) => choice?.action === 'replace') ?? choices.find((choice) => choice?.action === 'remove')
            return [entry.name, pick ? repairChoiceValue(pick) : '']
          }))

        /** Whether every package has a choice, so the repair can run as a whole. */
        const repairComplete = (repair, selections) =>
          (repair?.packages ?? []).length > 0
          && (repair.packages ?? []).every((entry) => (selections?.[entry.name] ?? '') !== '')

        /** Whether any picked choice is a DSH exact-version exemption. */
        const repairExempts = (repair, selections) =>
          (repair?.packages ?? []).some((entry) => selections?.[entry.name] === 'exempt')

        /** The choices the person picked, in the shape the Host expects. */
        const repairChoices = (repair, selections) =>
          (repair?.packages ?? []).flatMap((entry) => {
            const value = selections?.[entry.name] ?? ''
            if (value === 'remove' || value === 'exempt') return [{ name: entry.name, action: value }]
            if (value.startsWith('replace:')) return [{ name: entry.name, action: 'replace', version: value.slice('replace:'.length) }]
            return []
          })

        /** One installer finding, whatever shape the Host reported it in. */
        const incompatibleLine = (entry) => {
          if (typeof entry === 'string') return entry
          if (entry?.runtimeVersion !== undefined && (entry?.name || entry?.plugin)) {
            const requirements = Array.isArray(entry.requirements)
              ? entry.requirements.map((row) => (typeof row === 'string' ? row : [row?.requirement ?? row?.name, row?.range].filter(Boolean).join(' '))).join(', ')
              : typeof entry.requirements === 'string'
                ? entry.requirements
                : entry.requirements && typeof entry.requirements === 'object'
                  ? Object.entries(entry.requirements).map(([key, value]) => `${key} ${value}`).join(', ')
                  : ''
            return format(t('{plugin} requires {requirements}; this DSH is {version}.'), {
              plugin: [entry.name ?? entry.plugin, entry.version].filter(Boolean).join('@'),
              requirements,
              version: entry.runtimeVersion,
            })
          }
          if (entry?.kind === 'version' || entry?.kind === 'platform') return compatibilityReasonLine(entry)
          if (entry?.detail) return `${entry.plugin ?? entry.name ?? ''}: ${entry.detail}`
          if (entry?.name || entry?.plugin) return [entry.name ?? entry.plugin, entry.version].filter(Boolean).join('@')
          return JSON.stringify(entry)
        }

        /** Dropdown options on the issue form, in the exact English spelling the form declares. */
        const REPORT_TYPES = Object.freeze(['Bug', 'Feature request', 'Question'])

        /** Localized label for one report type, keeping the English value as the URL payload. */
        const reportTypeLabel = (value) => {
          if (value === 'Feature request') return t('Feature request')
          if (value === 'Question') return t('Question')
          return t('Bug')
        }

        /**
         * Only a bug report carries steps to reproduce and an expected-behavior
         * field: a feature request or a question has neither to fill in, and
         * showing them empty would just look like unfinished required fields.
         */
        const isBugReport = (reportType) => reportType === 'Bug' || reportType === undefined

        /** The label the single description field carries for one report type. */
        const summaryLabel = (reportType) => {
          if (reportType === 'Feature request') return t('What would you like?')
          if (reportType === 'Question') return t('Your question')
          return t('What happened?')
        }

        /** The placeholder the single description field carries for one report type. */
        const summaryPlaceholder = (reportType) => {
          if (reportType === 'Feature request') return t('Describe the feature you would like, and why it would help.')
          if (reportType === 'Question') return t('Ask your question here.')
          return t('What did you do, what happened, and what did you expect instead?')
        }

        /** Longest issue-creation URL this page will open before shortening the report. */
        const ISSUE_URL_MAX = 6000

        /** Labels for the diagnostics fields, in the order the environment section lists them. */
        const DIAGNOSTIC_LABELS = Object.freeze([
          ['os', 'OS'],
          ['dshVersion', 'DSH'],
          ['pluginVersion', 'dsh-settings-sync'],
          ['nodeVersion', 'Node'],
          ['gitVersion', 'git'],
          ['launcher', 'Launcher'],
          ['environment', 'Environment'],
          ['environmentBranch', 'Environment branch'],
          ['environmentDefault', 'Default environment'],
          ['environmentCount', 'Environments'],
          ['remoteConfigured', 'Remote configured'],
          ['autoPush', 'Automatic upload'],
          ['autoPull', 'Check on startup'],
          ['uploadIntervalValue', 'Upload interval value'],
          ['uploadIntervalUnit', 'Upload interval unit'],
          ['dataPathCount', 'Plugin data paths'],
          ['hasSnapshot', 'Has snapshot'],
          ['synced', 'Synced'],
          ['lastRunAction', 'Last run action'],
          ['lastRunOk', 'Last run ok'],
        ])

        /**
         * The read-only Markdown list the environment section starts from. Keys the
         * host never returned, or returns as \`undefined\`, render as \`unknown\` rather
         * than being silently dropped, so a missing field is visible instead of
         * looking like a deliberately empty one.
         *
         * @param {Record<string, unknown> | null | undefined} diagnostics
         * @returns {string}
         */
        function composeEnvironment(diagnostics) {
          const fields = diagnostics ?? {}
          return DIAGNOSTIC_LABELS.map(([key, label]) => {
            const value = fields[key]
            const text = value === undefined || value === null || value === '' ? 'unknown' : String(value)
            return `- ${label}: ${text}`
          }).join('\n')
        }

        /**
         * Assemble the GitHub issue-creation URL from the drafted report. Longer
         * fields are shortened, in a fixed order, until the whole URL fits under
         * {@link ISSUE_URL_MAX}; the environment section is never shortened, since
         * it is short and the one part the reader is least likely to be able to
         * retype from memory.
         *
         * @param {{ issuesUrl: string, reportType: string, summary: string, steps: string, expected: string, logs: string, environment: string, attachEnvironment: boolean }} input
         * @returns {{ url: string, truncated: boolean }}
         */
        function buildIssueUrl(input) {
          if (typeof input.issuesUrl !== 'string' || !input.issuesUrl.startsWith('https://github.com/')) {
            throw new Error('missing-repository')
          }
          const draft = {
            summary: input.summary ?? '',
            steps: input.steps ?? '',
            expected: input.expected ?? '',
            logs: input.logs ?? '',
          }
          let truncated = false
          const shrinkOrder = ['logs', 'steps', 'expected', 'summary']
          const titlePrefix = '[Bug]: '
          const build = () => {
            const params = new URLSearchParams()
            params.set('template', 'bug_report.yml')
            params.set('title', titlePrefix + (draft.summary.split('\n')[0] || '').slice(0, 80))
            params.set('report-type', input.reportType ?? 'Bug')
            params.set('summary', draft.summary)
            if (draft.steps) params.set('steps', draft.steps)
            if (draft.expected) params.set('expected', draft.expected)
            if (draft.logs) params.set('logs', draft.logs)
            if (input.attachEnvironment !== false && input.environment) params.set('environment', input.environment)
            return `${input.issuesUrl}?${params.toString()}`
          }
          let url = build()
          let round = 0
          while (url.length > ISSUE_URL_MAX && round < shrinkOrder.length * 4) {
            const key = shrinkOrder[round % shrinkOrder.length]
            const current = draft[key]
            if (current.length > 200) {
              draft[key] = current.slice(0, Math.max(200, Math.floor(current.length * 0.7))) + '\n…(truncated)'
              truncated = true
            } else if (current.length > 0) {
              draft[key] = ''
              truncated = true
            }
            url = build()
            round += 1
          }
          return { url, truncated }
        }

        /**
         * The backend a configuration or a status answer stands for.
         *
         * A status from a Host that predates the backend field carries none; the
         * page then behaves exactly as it did for a git repository.
         */
        const backendOf = (value) => (value === 'webdav' ? 'webdav' : 'git')

        /** The reader-facing name of one backend. */
        const backendLabel = (value) => (backendOf(value) === 'webdav' ? t('WebDAV') : t('Git'))

        /**
         * The configuration patch one save sends.
         *
         * Only the keys the chosen backend uses are sent, so saving a WebDAV form
         * never rewrites a stored repository address (and the other way round).
         * The password is sent only when the reader typed one: an empty string is
         * the explicit "clear it" signal, while an untouched field must never
         * overwrite the password already saved on this device.
         */
        const configPatch = (config) => {
          const backend = backendOf(config?.backend)
          const patch = {
            backend,
            branch: config?.branch,
            autoPush: config?.autoPush === true,
            autoPull: config?.autoPull !== false,
            uploadIntervalValue: config?.uploadIntervalValue,
            uploadIntervalUnit: config?.uploadIntervalUnit,
          }
          if (Array.isArray(config?.dataPaths)) patch.dataPaths = config.dataPaths
          if (backend === 'webdav') {
            patch.webdavUrl = String(config?.webdavUrl ?? '')
            patch.webdavUsername = String(config?.webdavUsername ?? '')
            if (typeof config?.webdavPassword === 'string') patch.webdavPassword = config.webdavPassword
            return patch
          }
          patch.repoUrl = String(config?.repoUrl ?? '')
          return patch
        }

        /**
         * Whether one status answer reports work a backend switch would leave
         * behind: pending changes, or a worktree the page cannot diff yet.
         */
        const hasUnuploaded = (status) => {
          if (status?.dirty === true) return true
          if ((status?.pending?.length ?? 0) > 0) return true
          return (status?.diff ?? []).some((row) => row.status !== 'same')
        }

        async function post(method, params) {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ method, params }),
            cache: 'no-store',
          })
          let payload
          try {
            payload = await response.json()
          } catch {
            throw new Error(`HTTP ${response.status}`)
          }
          // A refused operation is not a failed request. The route answers one
          // with HTTP 200 and `{ ok: false, data }`, and that `data` is the whole
          // answer: `blocked`, `willWrite`, `ownConfig`. Failing on
          // `payload.ok` here would turn every confirmation into an error line
          // and hide the buttons that ask for the consent.
          if (!response.ok) throw new Error(payload?.error || payload?.data?.message || `HTTP ${response.status}`)
          if (!payload?.data) throw new Error(payload?.error || `HTTP ${response.status}`)
          return payload.data
        }

        /**
         * One version list: its filter, page and loading state, and the call
         * that fills it. Remote sync and the archive folder each hold one, so
         * they page and filter the same way and never share a row.
         *
         * @param {(params: Record<string, unknown>) => Promise<Record<string, any>>} fetchPage
         */
        function useVersionList(fetchPage) {
          const [open, setOpen] = React.useState(false)
          const [versions, setVersions] = React.useState(null)
          const [error, setError] = React.useState(null)
          const [loading, setLoading] = React.useState(false)
          const [filterDraft, setFilterDraft] = React.useState(EMPTY_FILTER)
          const [filterApplied, setFilterApplied] = React.useState(null)
          const [page, setPage] = React.useState(1)
          const [more, setMore] = React.useState(false)
          const [scanned, setScanned] = React.useState(0)
          const [scanLimited, setScanLimited] = React.useState(false)
          const [skipped, setSkipped] = React.useState(null)
          const fetchRef = React.useRef(fetchPage)
          fetchRef.current = fetchPage
          const loadVersions = React.useCallback(async (filter, requestedPage) => {
            // A reversed range is answered here instead of by the engine: the
            // engine would refuse it over the wire for the same reason.
            if (filter.from !== '' && filter.to !== '' && filter.from > filter.to) {
              setError(t('The start day is after the end day.'))
              setVersions((current) => current ?? [])
              return
            }
            const targetPage = Number.isSafeInteger(requestedPage) && requestedPage >= 1 ? requestedPage : 1
            setLoading(true)
            try {
              const result = await fetchRef.current({
                from: filter.from,
                to: filter.to,
                compatibility: filter.compatibility,
                page: targetPage,
                limit: VERSION_PAGE_SIZE,
              })
              if (result.ok === false) {
                // A refused filter is a result, not a transport error: keep the
                // list the reader is looking at and show why nothing moved.
                setError(String(result.message ?? ''))
                setVersions((current) => current ?? [])
                return
              }
              setVersions(result.versions ?? [])
              setFilterApplied(isEmptyFilter(filter) ? null : { from: filter.from, to: filter.to, compatibility: filter.compatibility })
              const answeredPage = Number(result.page)
              setPage(Number.isSafeInteger(answeredPage) && answeredPage >= 1 ? answeredPage : targetPage)
              setMore(result.more === true)
              setScanned(Number(result.scanned ?? 0))
              setScanLimited(result.scanLimited === true)
              setSkipped(result.skipped ?? null)
              setError(null)
            } catch (failure) {
              setError(failure.message)
            } finally {
              setLoading(false)
            }
          }, [])
          return {
            open, setOpen, versions, error, loading, filterDraft, setFilterDraft,
            filterApplied, setFilterApplied, page, more, scanned, scanLimited, skipped, loadVersions,
          }
        }

        /** The filter one list is actually showing, in the reader's words. */
        const filterText = (filterApplied) => {
          if (filterApplied === null) return null
          const days =
            filterApplied.from !== '' && filterApplied.to !== ''
              ? format(t('Versions from {from} to {to}'), { from: filterApplied.from, to: filterApplied.to })
              : filterApplied.from !== ''
                ? format(t('Versions since {from}'), { from: filterApplied.from })
                : filterApplied.to !== ''
                  ? format(t('Versions up to {to}'), { to: filterApplied.to })
                  : null
          const verdicts =
            filterApplied.compatibility.length === 0
              ? null
              : t('Plugin compatibility') + ': ' + filterApplied.compatibility.map(compatibilityLabel).join(', ')
          return [days, verdicts].filter(Boolean).join(' · ')
        }

        /** Which environment and device one archive came from, for its row. */
        const environmentArchiveLabel = (version) => {
          const name = version.environment?.name || version.environment?.branch || version.branch || t('Default environment')
          return version.device ? name + ' · ' + version.device : name
        }

        function SyncSection() {
          const [status, setStatus] = React.useState(null)
          const [draft, setDraft] = React.useState(null)
          const [busy, setBusy] = React.useState(null)
          const [error, setError] = React.useState(null)
          const [notice, setNotice] = React.useState(null)
          const [refreshKey, setRefreshKey] = React.useState(0)
          const [picker, setPicker] = React.useState(null)
          const [pendingAdd, setPendingAdd] = React.useState(null)
          /** Remote versions: the commits of the current environment's branch. */
          const remoteList = useVersionList((params) => post('history', params))
          /** Archive versions: the .zip files of the archive folder. */
          const archiveList = useVersionList((params) => post('archiveHistory', params))
          /** The local folder or zip picker of the archive card, or null. */
          const [fsPicker, setFsPicker] = React.useState(null)
          const [restoreCandidate, setRestoreCandidate] = React.useState(null)
          const [restoreAck, setRestoreAck] = React.useState(false)
          // The compatibility repair dialog: what the Host offered, what the
          // person picked, and the diagnostics of a failed attempt.
          const [repairOpen, setRepairOpen] = React.useState(null)
          const [diffOpen, setDiffOpen] = React.useState(null)
          const [feedback, setFeedback] = React.useState(null)
          const [feedbackDiagnostics, setFeedbackDiagnostics] = React.useState(null)
          const [feedbackError, setFeedbackError] = React.useState(null)
          const [feedbackBusy, setFeedbackBusy] = React.useState(false)
          const [feedbackNotice, setFeedbackNotice] = React.useState(null)
          const [feedbackFindings, setFeedbackFindings] = React.useState(null)
          const [envEditable, setEnvEditable] = React.useState(false)
          const [envDirty, setEnvDirty] = React.useState(false)
          const [createOpen, setCreateOpen] = React.useState(false)
          const [createName, setCreateName] = React.useState('')
          const [createBranch, setCreateBranch] = React.useState('')
          const [createError, setCreateError] = React.useState(null)
          const [discovered, setDiscovered] = React.useState(null)
          const [joinError, setJoinError] = React.useState(null)
          const [switchCandidate, setSwitchCandidate] = React.useState(null)
          /** The backend the reader picked before confirming it, or null. */
          const [backendCandidate, setBackendCandidate] = React.useState(null)
          /** Whether the connection fields are shown; null follows whether a remote is configured. */
          const [connectionOpen, setConnectionOpen] = React.useState(null)
          const [renameOpen, setRenameOpen] = React.useState(false)
          const [renameName, setRenameName] = React.useState('')
          const [deleteCandidate, setDeleteCandidate] = React.useState(null)
          /** The environment just created, waiting for the reader's decision to switch. */
          const [createdEnvironment, setCreatedEnvironment] = React.useState(null)
          const [envHelpOpen, setEnvHelpOpen] = React.useState(false)
          /** The environment the draft's per-environment values belong to. */
          const draftEnvironment = React.useRef(null)

          // The environment help bubble opens on hover and pins open on click. A
          // click anywhere else releases the pin; Escape is left to the settings
          // dialog, so the bubble never steals the key that closes the page.
          React.useEffect(() => {
            if (!envHelpOpen) return undefined
            const dismiss = (event) => {
              if (event.target && typeof event.target.closest === 'function' && event.target.closest('.dsh-sync__help-anchor')) return
              setEnvHelpOpen(false)
            }
            window.addEventListener('pointerdown', dismiss)
            return () => {
              window.removeEventListener('pointerdown', dismiss)
            }
          }, [envHelpOpen])

          const load = React.useCallback(async () => {
            try {
              const next = await post('status', {})
              setStatus(next)
              // A switch changes the per-environment values in the draft (the data
              // path list); keeping the old draft would save one environment's list
              // into another. The rest of the draft is global and follows either way.
              setDraft((current) => {
                const environment = next.environment?.id ?? null
                if (current === null || draftEnvironment.current !== environment) {
                  draftEnvironment.current = environment
                  return next.config
                }
                return current
              })
              setError(null)
            } catch (failure) {
              setError(failure.message)
            }
          }, [])

          React.useEffect(() => {
            void load()
          }, [load, refreshKey])

          /** Run one action; its notice is shown in the card that started it. */
          const act = async (key, run, card = 'remote') => {
            setBusy(key)
            setError(null)
            setNotice(null)
            try {
              const result = await run()
              setNotice(result === undefined || result === null ? result : { card, ...result })
              setRefreshKey((key) => key + 1)
            } catch (failure) {
              setError(failure.message)
            } finally {
              setBusy(null)
            }
          }

          /**
           * Drop a typed password from the draft once it has been saved: the
           * field must start empty again, so pressing Save twice never sends the
           * same secret a second time.
           */
          const discardPasswordDraft = () => {
            setDraft((current) => (current === null || typeof current.webdavPassword !== 'string'
              ? current
              : { ...current, webdavPassword: undefined }))
          }

          const saveConfig = () =>
            act('save', async () => {
              await post('saveConfig', configPatch(draft ?? status?.config ?? {}))
              discardPasswordDraft()
              return { message: t('Saved configuration.') }
            })

          const check = () =>
            act('check', async () => {
              const result = await post('pull', { dryRun: true })
              const pending = result.diff ?? []
              return {
                tone: result.compatibility?.status === 'conflict' ? 'warn' : 'ok',
                message: pending.length > 0
                  ? format(t('{count} file(s) differ from the repository'), { count: pending.length })
                  : t('The repository is already up to date.'),
                diff: pending,
                notes: result.notes,
                conflicts: result.conflicts,
                compatibility: result.compatibility,
              }
            })

          const upload = () =>
            act('upload', async () => {
              const result = await post('push', {})
              if (result.blocked === 'secrets') {
                return {
                  tone: 'error',
                  message: format(t('Refused to upload: {count} credential-shaped value(s) found.'), { count: result.findings?.length ?? 0 }),
                  findings: result.findings ?? [],
                }
              }
              return {
                tone: result.ok ? 'ok' : 'error',
                message: result.ok
                  ? result.seeded === true
                    ? t('Uploaded; the repository was empty and now carries this configuration.')
                    : result.committed
                      ? t('Uploaded.')
                      : t('Nothing to upload.')
                  : String(result.message ?? ''),
                notes: result.notes,
                conflicts: result.conflicts,
              }
            })

          /**
           * The reader-facing sentence for one refusal the page can explain, or
           * undefined for an answer that is not a refusal.
           */
          const blockedText = (result) => {
            if (result.blocked === 'conflicts') {
              return format(t('The merge left conflicts in: {files}'), { files: (result.conflicts ?? []).join(', ') })
            }
            if (result.blocked === 'no-snapshot') {
              return result.emptyRemote === true
                ? t('The repository is empty. Upload from one device to seed it.')
                : t('The repository holds no configuration snapshot yet. Upload from one device first.')
            }
            if (result.blocked === 'dirty') return t('The sync worktree has uncommitted changes; run an upload first.')
            if (result.blocked === 'merge-failed') {
              const reason = (result.conflicts ?? []).length > 0
                ? (result.conflicts ?? []).join(', ')
                : String(result.notes?.at(-1) ?? result.message ?? '')
              return format(t('The repository could not be merged with this device\'s snapshots: {reason}'), { reason })
            }
            return undefined
          }

          /**
           * Open the repair dialog for a compatibility refusal that carries
           * repair options. `stale` marks options the Host refreshed because
           * the ones on screen no longer applied.
           */
          const openRepair = (target, result, stale = false) => {
            setRepairOpen({
              ...target,
              compatibility: result.compatibility ?? target.compatibility,
              repair: result.repair,
              selections: repairDefaults(result.repair),
              riskAccepted: false,
              copied: false,
              stale,
              failure: null,
              drift: result.drift ?? target.drift ?? [],
            })
          }

          /** Copy the suggested DSH switch command; the field stays selectable when the clipboard is unavailable. */
          const copyRuntimeCommand = async (command) => {
            try {
              if (!navigator.clipboard?.writeText) return
              await navigator.clipboard.writeText(command)
              setRepairOpen((current) => current && ({ ...current, copied: true }))
            } catch {
              // The command is still shown in full and can be selected by hand.
            }
          }

          /** The diagnostics of an install that failed after a repaired apply. */
          const installFailure = (result) => ({
            log: String(result.install?.log ?? result.log ?? ''),
            incompatible: result.install?.incompatible ?? result.incompatible ?? [],
            conflicts: result.conflicts ?? [],
            rolledBack: result.rolledBack ?? result.install?.rolledBack,
          })

          /** Why a repaired apply failed to install: rollback state, findings, and the log. */
          const renderInstallFailure = (failure) =>
            h(
              'div',
              { className: 'dsh-sync__hint dsh-sync__error', style: { marginTop: 6 } },
              failure.message ? h('div', null, failure.message) : null,
              failure.rolledBack === true
                ? h('div', { className: 'dsh-sync__ok' }, t('This device was rolled back to its previous configuration.'))
                : failure.rolledBack === false
                  ? h('div', null, t('The previous configuration was not restored automatically.'))
                  : null,
              (failure.incompatible ?? []).length > 0
                ? h('div', null, t('The installer still found incompatible plugins:'), h('pre', null, failure.incompatible.map(incompatibleLine).join('\n')))
                : null,
              (failure.conflicts ?? []).length > 0
                ? h('details', { className: 'dsh-sync__details' }, h('summary', null, t('Conflicts')), h('pre', null, failure.conflicts.join('\n')))
                : null,
              failure.log
                ? h('details', { className: 'dsh-sync__details' }, h('summary', null, t('Install log')), h('pre', null, String(failure.log).slice(-4000)))
                : null,
            )

          /** The notice for one answer of `pull` that applies the repository state. */
          const downloadOutcome = (result) => {
              if (result.blocked === 'install-failed') {
                return {
                  tone: 'error',
                  message: t('The repaired configuration could not be installed.'),
                  installFailure: installFailure(result),
                }
              }
              if (result.blocked === 'repair-stale') {
                return { tone: 'warn', message: t('The repair options changed. Start the download or restore again to see the current ones.') }
              }
              if (result.blocked === 'compatibility') {
                return {
                  tone: 'warn',
                  message: format(t('This repository configuration has plugin conflicts with this DSH ({version}).'), {
                    version: result.compatibility?.runtimeVersion ?? '',
                  }),
                  compatibility: result.compatibility,
                  repair: result.repair,
                  confirmation: {
                    reason: 'compatibility',
                    willWrite: result.willWrite ?? [],
                    willDelete: result.willDelete ?? [],
                    drift: result.drift ?? [],
                    ownConfig: result.ownConfig,
                  },
                }
              }
              if (result.blocked === 'drift' || result.blocked === 'confirm') {
                const drift = (result.drift ?? []).map((row) => row.file)
                return {
                  tone: 'warn',
                  message: result.blocked === 'confirm'
                    ? t('This device already has its own configuration. Downloading replaces it with the repository state.')
                    : format(t('This device has unsynced edits to: {files}'), { files: drift.join(', ') }),
                  confirmation: {
                    reason: result.blocked === 'confirm' ? 'first-apply' : 'drift',
                    willWrite: result.willWrite ?? [],
                    willDelete: result.willDelete ?? [],
                    ownConfig: result.ownConfig,
                  },
                }
              }
              if (result.blocked === 'conflicts') {
                return { tone: 'error', message: blockedText(result), conflicts: result.conflicts }
              }
              if (result.blocked === 'no-snapshot') {
                return { tone: 'warn', message: blockedText(result) }
              }
              if (result.blocked === 'dirty' || result.blocked === 'merge-failed') {
                return { tone: 'error', message: blockedText(result), conflicts: result.conflicts }
              }
              if (!result.ok) return { tone: 'error', message: String(result.message ?? '') }
              if (!result.applied?.length && !result.removed?.length) {
                return { tone: 'ok', message: t('The repository is already up to date.') }
              }
              return {
                tone: 'ok',
                message: t('Applied. Restart the Host to load the new configuration.'),
                applied: result.applied,
                removed: result.removed,
                backupDir: result.backupDir,
                rollbackPoint: result.rollbackPoint,
                install: result.install,
                restartRequired: result.restartRequired,
              }
          }

          const download = (confirm, acceptCompatibility) =>
            act('download', async () => {
              const result = await post('pull', {
                confirm: confirm === true,
                ...(acceptCompatibility === true ? { acceptCompatibility: true } : {}),
              })
              if (result.blocked === 'compatibility' && result.repair) openRepair({ source: 'download' }, result)
              return downloadOutcome(result)
            })

          /**
           * Undo the newest apply of one store: remote sync or the archive folder.
           *
           * Both stores write the same profile, so a rollback whose files changed
           * since (the other store applied something, or a person edited them)
           * stops and names them; the confirmation in its notice runs it anyway.
           */
          const rollback = (stack, confirm) =>
            act(stack === 'archive' ? 'archive-rollback' : 'rollback', async () => {
              const consent = confirm === true ? { confirm: true } : {}
              const result = stack === 'archive' ? await post('archiveRollback', consent) : await post('rollback', consent)
              if (result.blocked === 'nothing-to-roll-back') {
                return {
                  tone: 'warn',
                  message: stack === 'archive'
                    ? t('Nothing to roll back yet. Restore an archive first.')
                    : t('Nothing to roll back yet. Apply a download first.'),
                }
              }
              if (result.blocked === 'superseded') {
                return {
                  tone: 'warn',
                  message: format(t('These files changed after that apply: {files}'), { files: (result.changed ?? []).join(', ') }),
                  rollbackConfirm: { stack },
                }
              }
              if (result.blocked === 'backup-missing') {
                return {
                  tone: 'error',
                  message: t('The backup for this rollback point is missing; restore it by hand from the path below.'),
                  backupDir: result.backupDir,
                }
              }
              if (!result.ok) return { tone: 'error', message: String(result.message ?? '') }
              return {
                tone: 'ok',
                message: format(t('Rolled back to the configuration from {at}.'), { at: formatTime(result.rollbackPoint?.createdAt) }),
                restored: result.restored,
                removedAgain: result.removed,
                remaining: result.remaining,
                backupDir: result.backupDir,
                install: result.install,
                restartRequired: result.restartRequired,
              }
            }, stack === 'archive' ? 'archive' : 'remote')

          /** The reader-facing explanation of a refused archive operation. */
          const archiveRefusal = (result) => {
            const known = {
              'archive-path': t('The archive path must name an existing .zip file.'),
              'archive-corrupt': t('The archive is damaged or was not written by this plugin.'),
              'foreign-profile': t('The archive belongs to another profile.'),
              'archive-too-large': t('The archive is larger than this plugin can read; sync it through git or WebDAV instead.'),
              'no-snapshot': t('This device has no configuration files to export.'),
              'unknown-archive': t('That archive is no longer in the archive folder.'),
              secrets: format(t('The archive carries credential-shaped values: {count}.'), { count: result.findings?.length ?? 0 }),
            }
            return {
              tone: result.blocked === 'secrets' ? 'error' : 'warn',
              message: known[result.blocked] ?? String(result.message ?? ''),
              findings: result.findings,
            }
          }

          /** Write this device's configuration into one zip in the archive folder. */
          const exportArchive = () =>
            act('export-archive', async () => {
              const result = await post('exportArchive', {})
              if (!result.ok) return archiveRefusal(result)
              archiveList.setOpen(true)
              return {
                tone: 'ok',
                message: format(t('Exported {count} file(s) as {name}.'), { count: result.files ?? 0, name: result.id }),
              }
            }, 'archive')

          /** Copy one picked zip into the archive folder; nothing is applied. */
          const loadArchive = (file) =>
            act('load-archive', async () => {
              setFsPicker(null)
              const result = await post('loadArchive', { path: file })
              if (!result.ok) return archiveRefusal(result)
              archiveList.setOpen(true)
              return {
                tone: 'ok',
                message: result.duplicate === true
                  ? format(t('The archive folder already holds this archive as {name}.'), { name: result.id })
                  : result.loaded === false
                    ? format(t('{name} is already in the archive folder.'), { name: result.id })
                    : format(t('Loaded the archive as {name}. Restore it from the list to apply it.'), { name: result.id }),
              }
            }, 'archive')

          /** Save the folder the archive card exports to and lists. */
          const saveArchiveDir = (dir) =>
            act('archive-dir', async () => {
              setFsPicker(null)
              await post('saveConfig', { ...configPatch(draft ?? status?.config ?? {}), archiveDir: dir })
              return { tone: 'ok', message: dir === '' ? t('The archive folder is back to the default.') : format(t('The archive folder is now {path}.'), { path: dir }) }
            }, 'archive')

          /** Open the local picker: `dir` chooses the archive folder, `zip` a file to load. */
          const openFsPicker = async (mode, start) => {
            setFsPicker({ mode, path: start ?? '', entries: [], loading: true, error: null, showHidden: fsPicker?.showHidden === true })
            try {
              const result = await post('browseFs', { path: start ?? '', mode })
              setFsPicker((current) => ({ ...result.listing, mode, loading: false, error: null, showHidden: current?.showHidden === true }))
            } catch (failure) {
              setFsPicker((current) => ({ ...(current ?? { mode, path: start ?? '', entries: [] }), loading: false, error: failure.message }))
            }
          }

          /**
           * Show what one version changed. Read-only: nothing on this device is
           * written, and a refusal arrives as an error line inside the dialog.
           * A remote version is compared with its parent commit, an archive with
           * the archive listed before it.
           */
          const showDiff = async (version, source = 'remote') => {
            const subtitleOf = (shown) => formatTime(shown?.at) + ' · ' + String(shown?.short ?? '')
            const base = {
              kind: 'version',
              title: source === 'archive' ? t('Changes in this archive') : t('Changes in this version'),
              subtitle: subtitleOf(version),
              empty: t('No changes in this version.'),
              counted: t('{count} file(s) changed'),
              loading: true,
              error: null,
              files: [],
              data: [],
              patch: '',
              truncated: false,
            }
            setDiffOpen(base)
            try {
              const result = source === 'archive'
                ? await post('archiveDiff', { id: version.id })
                : await post('versionDiff', { commit: version.hash })
              const shown = result.version ?? version
              setDiffOpen({
                ...base,
                subtitle: subtitleOf(shown)
                  + (source === 'archive' && result.base ? ' · ' + format(t('compared with {name}'), { name: result.base.short }) : ''),
                loading: false,
                error: result.ok === false ? archiveRefusal(result).message : null,
                files: result.files ?? [],
                patch: result.patch ?? '',
                truncated: result.truncated === true,
              })
            } catch (failure) {
              setDiffOpen({ ...base, loading: false, error: failure.message })
            }
          }

          /**
           * Show what the download would write. The call is a dry run, so pressing
           * the button can never touch the profile; a refusal the page has a
           * sentence for replaces the patch with that sentence.
           */
          const showPendingDiff = async () => {
            const base = {
              kind: 'pending',
              title: t('What the download would change'),
              subtitle: null,
              empty: t('Nothing would change.'),
              counted: t('{count} file(s) would change'),
              loading: true,
              error: null,
              files: [],
              data: [],
              patch: '',
              truncated: false,
            }
            setDiffOpen(base)
            try {
              const result = await post('pull', { dryRun: true, withPatch: true })
              const changes = result.changes ?? {}
              setDiffOpen({
                ...base,
                loading: false,
                error: blockedText(result) ?? null,
                files: changes.files ?? [],
                data: changes.data ?? [],
                truncated: changes.truncated === true,
              })
            } catch (failure) {
              setDiffOpen({ ...base, loading: false, error: failure.message })
            }
          }


          /** Ask the Host what restoring one version would change; writes nothing. */
          const previewRestore = async (version, source = 'remote') => {
            setBusy('restore-preview')
            setError(null)
            setNotice(null)
            setRestoreAck(false)
            try {
              const result = source === 'archive'
                ? await post('restoreArchive', { id: version.id, dryRun: true, withPatch: true })
                : await post('restoreVersion', { commit: version.hash, dryRun: true, withPatch: true })
              if (result.ok === false) {
                setNotice({ card: source, ...archiveRefusal(result) })
                return
              }
              // The preview already stages that version, so the diff rides along
              // instead of costing a second read.
              setRestoreCandidate({
                source,
                version: result.version ?? version,
                pending: result.pending ?? [],
                willWrite: result.willWrite ?? [],
                willDelete: result.willDelete ?? [],
                drift: result.drift ?? [],
                notes: result.notes ?? [],
                compatibility: result.compatibility,
                repair: result.repair,
                changes: result.changes,
              })
            } catch (failure) {
              setError(failure.message)
            } finally {
              setBusy(null)
            }
          }

          const restoreVersion = () => {
            const candidate = restoreCandidate
            const source = candidate?.source === 'archive' ? 'archive' : 'remote'
            return act('restore', async () => {
              if (!candidate) return { tone: 'error', message: t('That version is no longer available.') }
              const conflict = candidate.compatibility?.status === 'conflict'
              const consent = { confirm: true, ...(conflict ? { acceptCompatibility: true } : {}) }
              const result = source === 'archive'
                ? await post('restoreArchive', { id: candidate.version.id, ...consent })
                : await post('restoreVersion', { commit: candidate.version.hash, ...consent })
              setRestoreCandidate(null)
              setRestoreAck(false)
              return restoreOutcome(candidate, source, result)
            }, source)
          }

          /** The notice for one answer of a restore that writes this device. */
          const restoreOutcome = (candidate, source, result) => {
              if (result.blocked === 'install-failed') {
                return {
                  tone: 'error',
                  message: t('The repaired configuration could not be installed.'),
                  installFailure: installFailure(result),
                }
              }
              if (result.blocked === 'repair-stale') {
                return { tone: 'warn', message: t('The repair options changed. Start the download or restore again to see the current ones.') }
              }
              if (result.blocked === 'compatibility') {
                setRestoreCandidate({ ...candidate, compatibility: result.compatibility ?? candidate.compatibility })
                return {
                  tone: 'warn',
                  message: format(t('This version has plugin conflicts with this DSH ({version}).'), {
                    version: result.compatibility?.runtimeVersion ?? '',
                  }),
                }
              }
              if (result.blocked === 'unknown-version') {
                return { tone: 'error', message: t('That version is no longer available.') }
              }
              if (result.blocked === 'not-in-history') {
                return { tone: 'error', message: t('That version is not in the branch history yet; download the branch first.') }
              }
              if (result.blocked === 'no-snapshot') {
                return { tone: 'warn', message: t('That version carries no configuration snapshot.') }
              }
              if (source === 'archive' && result.blocked) return archiveRefusal(result)
              if (!result.ok) return { tone: 'error', message: String(result.message ?? '') }
              if (!(result.applied ?? []).length && !(result.removed ?? []).length) {
                return { tone: 'ok', message: source === 'archive' ? t('This device\'s configuration already has the same content as this archive.') : t('This device already matches that version.') }
              }
              return {
                tone: 'ok',
                mode: 'restore',
                message: source === 'archive'
                  ? format(t('Restored the configuration from the archive {name}.'), { name: candidate.version.id })
                  : format(t('Restored the configuration from {at}.'), { at: formatTime(result.version?.at) }),
                restored: (result.applied ?? []).map((entry) => entry.file),
                removed: result.removed ?? [],
                backupDir: result.backupDir,
                install: result.install,
                restartRequired: result.restartRequired,
                notes: result.notes,
              }
          }

          /**
           * Ask the Host for repair options of a conflicting restore. The call
           * sends neither `confirm` nor `acceptCompatibility`, so it stops at
           * the compatibility check (or, when that passes, at the restore
           * confirmation) and never writes; its refusal carries the options.
           */
          const reviewRestoreRepair = async () => {
            const candidate = restoreCandidate
            if (!candidate) return
            if (candidate.repair) {
              openRepair({ source: candidate.source === 'archive' ? 'archive' : 'restore', candidate }, candidate)
              return
            }
            setBusy('restore')
            setError(null)
            try {
              const result = candidate.source === 'archive'
                ? await post('restoreArchive', { id: candidate.version.id })
                : await post('restoreVersion', { commit: candidate.version.hash })
              if (result.blocked === 'confirm') {
                // Nothing conflicts any more: keep the dialog so the ordinary
                // Restore button carries on with the refreshed verdict.
                setRestoreCandidate({ ...candidate, compatibility: result.compatibility ?? candidate.compatibility, repair: undefined })
                return
              }
              if (result.blocked === 'compatibility') {
                setRestoreCandidate({ ...candidate, compatibility: result.compatibility ?? candidate.compatibility, repair: result.repair })
                openRepair({ source: candidate.source === 'archive' ? 'archive' : 'restore', candidate }, { ...candidate, ...result })
                return
              }
              // The conflict no longer stops the restore (the version or this
              // DSH changed); show whatever happened instead of a dialog.
              setRestoreCandidate(null)
              setRestoreAck(false)
              setNotice({ card: candidate.source === 'archive' ? 'archive' : 'remote', ...restoreOutcome(candidate, candidate.source === 'archive' ? 'archive' : 'remote', result) })
              setRefreshKey((key) => key + 1)
            } catch (failure) {
              setError(failure.message)
            } finally {
              setBusy(null)
            }
          }

          /**
           * Carry out the repair choices the person picked, on the same call
           * that was refused. Only this click sends `confirm: true` with the
           * repair; a stale answer reopens the dialog with the fresh options.
           */
          const applyRepair = async () => {
            const open = repairOpen
            if (!open?.repair) return
            if (!repairComplete(open.repair, open.selections)) return
            if (repairExempts(open.repair, open.selections) && open.riskAccepted !== true) return
            const choices = repairChoices(open.repair, open.selections)
            const repair = { token: open.repair.token, choices }
            const source = open.source
            const card = source === 'archive' ? 'archive' : 'remote'
            setBusy('repair')
            setError(null)
            try {
              const result = source === 'download'
                ? await post('pull', { confirm: true, repair })
                : source === 'archive'
                  ? await post('restoreArchive', { id: open.candidate.version.id, confirm: true, repair })
                  : await post('restoreVersion', { commit: open.candidate.version.hash, confirm: true, repair })
              if (result.blocked === 'repair-stale' && result.repair) {
                openRepair(open, result, true)
                return
              }
              if (result.blocked === 'compatibility' && result.repair) {
                openRepair(open, result, true)
                return
              }
              if (result.blocked === 'install-failed') {
                setRepairOpen({ ...open, failure: installFailure(result) })
                setRefreshKey((key) => key + 1)
                return
              }
              setRepairOpen(null)
              if (source !== 'download') {
                setRestoreCandidate(null)
                setRestoreAck(false)
              }
              setNotice({ card, ...(source === 'download' ? downloadOutcome(result) : restoreOutcome(open.candidate, card, result)) })
              setRefreshKey((key) => key + 1)
            } catch (failure) {
              setRepairOpen({ ...open, failure: { message: failure.message, log: '', incompatible: [], conflicts: [] } })
            } finally {
              setBusy(null)
            }
          }

          const loadListing = async (rel) => {
            setPicker((current) => ({ path: rel ?? '', crumbs: current?.crumbs ?? [], entries: [], loading: true, error: null }))
            try {
              const result = await post('browse', { path: rel ?? '' })
              setPicker({ ...result.listing, loading: false, error: null })
            } catch (failure) {
              setPicker((current) => ({ ...(current ?? { path: '', crumbs: [], entries: [] }), loading: false, error: failure.message }))
            }
          }

          const openPicker = () => {
            void loadListing('')
          }

          const addPath = (rel) =>
            act('data', async () => {
              const current = draft?.dataPaths ?? status?.config?.dataPaths ?? []
              if (current.includes(rel)) return { tone: 'warn', message: t('This path is already in the list.') }
              const next = { ...(draft ?? status?.config ?? {}), dataPaths: [...current, rel] }
              const saved = await post('saveConfig', next)
              setDraft(saved.config)
              setPicker(null)
              setPendingAdd(null)
              return { tone: 'ok', message: t('Saved configuration.') }
            })

          const removePath = (rel) =>
            act('data', async () => {
              const current = draft?.dataPaths ?? status?.config?.dataPaths ?? []
              const next = { ...(draft ?? status?.config ?? {}), dataPaths: current.filter((value) => value !== rel) }
              const saved = await post('saveConfig', next)
              setDraft(saved.config)
              return { tone: 'ok', message: t('Saved configuration.') }
            })

          const choosePath = async (rel) => {
            try {
              const result = await post('describeDataPath', { path: rel })
              const warnings = (result.warnings ?? []).map((id) => WARNING_TEXT[id]).filter(Boolean)
              if (warnings.length === 0) {
                await addPath(result.path)
                return
              }
              setPendingAdd({ path: result.path, warnings, bytes: result.bytes ?? 0, files: result.files ?? 0 })
            } catch (failure) {
              setError(failure.message)
            }
          }

          /** The environment the page is acting on, as the last status showed. */
          const activeEnvironment = status?.environment ?? null

          const switchTo = (id, name) =>
            act('switch', async () => {
              const result = await post('switchEnvironment', { id })
              const target = (status?.environments ?? []).find((entry) => entry.id === id)
              const label = environmentLabel(target ?? { name: String(name ?? ''), branch: id })
              if (result.blocked === 'unsynced') {
                setSwitchCandidate({ kind: 'switch', id, name: label, pending: result.pending ?? [] })
                return { tone: 'warn', message: format(t('Switch to {name}?'), { name: label }) }
              }
              if (!result.ok) return { tone: 'error', message: String(result.message ?? '') }
              return { tone: 'ok', message: format(t('Switched to {name}.'), { name: environmentLabel(result.environment) }) }
            })

          /**
           * Finish a switch the engine refused because the outgoing channel has
           * unuploaded edits. `mode` is the reader's answer: upload them first, or
           * leave them on this device (nothing is deleted either way).
           */
          const confirmSwitch = (mode) =>
            act('switch', async () => {
              const candidate = switchCandidate
              if (!candidate) return { tone: 'error', message: t('No environment is selected; create or choose one first.') }
              const result = await post('switchEnvironment', { id: candidate.id, onUnsynced: mode })
              setSwitchCandidate(null)
              if (result.blocked === 'upload-failed') {
                return { tone: 'error', message: String(result.upload?.message ?? result.message ?? '') }
              }
              if (!result.ok) return { tone: 'error', message: refusalText(result) }
              return { tone: 'ok', message: format(t('Switched to {name}.'), { name: environmentLabel(result.environment) }) }
            })

          /** Open the creation form with a blank draft, so one refusal never seeds the next attempt. */
          const openCreate = () => {
            setCreateName('')
            setCreateBranch('')
            setCreateError(null)
            setCreateOpen(true)
          }

          const closeCreate = () => {
            setCreateOpen(false)
            setCreateError(null)
          }

          const createEnvironment = () =>
            act('env', async () => {
              const name = createName.trim()
              if (name === '') return { tone: 'error', message: t('Please name the environment.') }
              // An empty branch is left out entirely: the engine then derives one
              // from the name, and the page never has to reproduce that rule.
              const branch = createBranch.trim()
              const result = await post('createEnvironment', { name, ...(branch === '' ? {} : { branch }) })
              if (!result.ok) {
                // A refused creation keeps the form open with the reason next to
                // the fields, so the reader corrects the name instead of retyping it.
                const message = refusalText(result)
                setCreateError(message)
                return { tone: 'error', message }
              }
              setCreateOpen(false)
              // Creating does not switch on its own: the page asks, and switching
              // then runs through the same path the menu uses (including the
              // question about edits this device has not uploaded yet).
              setCreatedEnvironment({ id: result.environment.id, name: environmentLabel(result.environment) })
              return { tone: 'ok', message: format(t('Created the environment {name}.'), { name: environmentLabel(result.environment) }) }
            })

          /** Take the reader to the environment just created, through the normal switch. */
          const switchToCreated = () => {
            const created = createdEnvironment
            setCreatedEnvironment(null)
            if (created !== null) void switchTo(created.id, created.name)
          }

          /** Keep the current channel; the new one is in the menu when it is wanted. */
          const keepCreated = () => setCreatedEnvironment(null)

          const findEnvironments = async () => {
            setBusy('discover')
            setError(null)
            // A refusal belongs to the list that produced it; the new list carries
            // its own verdicts, so an old message under a now-joinable row would lie.
            setJoinError(null)
            setDiscovered((current) => ({ ...(current ?? {}), loading: true, error: null }))
            try {
              const result = await post('discoverEnvironments', {})
              setDiscovered({
                loading: false,
                error: result.ok === false ? String(result.message ?? '') : null,
                environments: result.environments ?? [],
                truncated: result.truncated === true,
              })
            } catch (failure) {
              setDiscovered({ loading: false, error: failure.message, environments: [] })
            } finally {
              setBusy(null)
            }
          }

          /**
           * One discovered row, updated in place after the engine's answer.
           *
           * The list is fetched once when the page opens; a join changes what the
           * row means, so the row is corrected from the answer instead of leaving
           * a stale button until the next discovery.
           */
          const patchDiscoveredRow = (branch, patch) => {
            setDiscovered((current) => {
              if (current === null) return current
              return {
                ...current,
                environments: (current.environments ?? []).map((row) => (row.branch === branch ? { ...row, ...patch } : row)),
              }
            })
          }

          /** Drop one discovered row whose branch no longer exists on the remote. */
          const dropDiscoveredRow = (branch) => {
            setDiscovered((current) => {
              if (current === null) return current
              return { ...current, environments: (current.environments ?? []).filter((row) => row.branch !== branch) }
            })
          }

          /**
           * Make a discovered channel available here. Joining never switches:
           * the select above is the one control that changes the current
           * environment, and its switch is what asks about unuploaded edits.
           */
          const joinEnvironment = (branch) =>
            act('env', async () => {
              setJoinError(null)
              const entry = (discovered?.environments ?? []).find((row) => row.branch === branch)
              const result = await post('joinEnvironment', { branch })
              if (!result.ok) {
                // The list sits at the top of the page and the status line at the
                // bottom, so a refusal is repeated next to the row that was pressed.
                const clash = String(entry?.name ?? '').trim()
                const message = result.blocked === 'name-conflict' && clash !== ''
                  ? format(t('This device already has an environment named {name}; rename it before joining.'), { name: clash })
                  : refusalText(result)
                setJoinError({ branch, message })
                if (result.blocked === 'name-conflict') patchDiscoveredRow(branch, { nameConflict: true })
                return { tone: 'error', message }
              }
              patchDiscoveredRow(branch, { known: true, nameConflict: false })
              return { tone: 'ok', message: format(t('Joined {name}. Switch to it in the environment menu above.'), { name: environmentLabel(result.environment) }) }
            })

          const renameEnvironment = () =>
            act('env', async () => {
              if (!activeEnvironment) return { tone: 'error', message: t('No environment is selected; create or choose one first.') }
              const result = await post('renameEnvironment', { id: activeEnvironment.id, name: renameName })
              if (!result.ok) return { tone: 'error', message: refusalText(result) }
              setRenameOpen(false)
              setRenameName('')
              return { tone: 'ok', message: format(t('Renamed the environment to {name}.'), { name: environmentLabel(result.environment) }) }
            })

          /**
           * The environment a deletion was started from.
           *
           * A channel this device already has deletes the local registration (and,
           * on request, the remote branch). A channel that only exists on the
           * remote has nothing local to remove, so the same dialog asks for the
           * remote branch itself and needs the confirmation before it can remove.
           */
          const openDelete = (entry) => {
            const local = (status?.environments ?? []).find((row) => row.branch === entry.branch)
            setDeleteCandidate({
              mode: local === undefined ? 'remote' : 'local',
              id: local === undefined ? entry.branch : local.id,
              branch: entry.branch,
              name: environmentLabel(local ?? entry),
              deleteRemote: false,
            })
          }

          const removeEnvironment = () =>
            act('delete', async () => {
              const candidate = deleteCandidate
              if (!candidate) return { tone: 'error', message: t('Select an environment first.') }
              if (candidate.mode === 'remote') {
                if (candidate.deleteRemote !== true) {
                  return { tone: 'error', message: t('Tick the confirmation before deleting the remote branch.') }
                }
                const result = await post('deleteRemoteEnvironment', { branch: candidate.branch, confirm: true })
                if (!result.ok) return { tone: 'error', message: refusalText(result) }
                setDeleteCandidate(null)
                dropDiscoveredRow(candidate.branch)
                return { tone: 'ok', message: format(t('Deleted the remote environment {name}.'), { name: candidate.name }) }
              }
              const result = await post('deleteEnvironment', {
                id: candidate.id,
                confirm: true,
                deleteRemote: candidate.deleteRemote === true,
              })
              if (!result.ok) return { tone: 'error', message: refusalText(result) }
              setDeleteCandidate(null)
              // The row stays listed unless its branch is gone as well: a kept
              // branch is joinable again from the same list.
              if (candidate.deleteRemote === true) {
                dropDiscoveredRow(candidate.branch)
              } else {
                patchDiscoveredRow(candidate.branch, { known: false, nameConflict: false })
              }
              return { tone: 'ok', message: format(t('Removed the environment {name}.'), { name: candidate.name }) }
            })
          /** Open the feedback dialog with a blank draft and start loading diagnostics. */
          const openFeedback = () => {
            setFeedback({ reportType: 'Bug', summary: '', steps: '', expected: '', logs: '', environment: '', attachEnvironment: true, confirmed: false })
            setFeedbackError(null)
            setFeedbackNotice(null)
            setFeedbackFindings(null)
            setEnvEditable(false)
            setEnvDirty(false)
            setFeedbackDiagnostics({ loading: true })
            void (async () => {
              try {
                const result = await post('diagnostics', {})
                const environment = composeEnvironment(result.fields)
                setFeedbackDiagnostics({ loading: false, issuesUrl: result.issuesUrl, fields: result.fields, environment })
                setFeedback((current) => (current ? { ...current, environment } : current))
              } catch (failure) {
                setFeedbackDiagnostics({ loading: false, issuesUrl: undefined, fields: undefined, environment: composeEnvironment(undefined), error: failure.message })
                setFeedback((current) => (current ? { ...current, environment: composeEnvironment(undefined) } : current))
              }
            })()
          }

          const closeFeedback = () => {
            setFeedback(null)
            setFeedbackDiagnostics(null)
          }

          const updateFeedback = (patch) => setFeedback((current) => (current ? { ...current, ...patch } : current))

          const restoreEnvironment = () => {
            updateFeedback({ environment: feedbackDiagnostics?.environment ?? '' })
            setEnvDirty(false)
          }

          /** Copy the full report to the clipboard, falling back to a selectable field when the API is unavailable. */
          const copyReportText = async (text) => {
            try {
              if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text)
                return true
              }
            } catch {
              // Falls through to the manual-selection path below.
            }
            return false
          }

          const reportText = (draft) => [
            `# ${reportTypeLabel(draft.reportType)}`,
            '',
            draft.summary,
            draft.steps ? `\n## ${t('Steps to reproduce')}\n${draft.steps}` : '',
            draft.expected ? `\n## ${t('Expected behavior')}\n${draft.expected}` : '',
            draft.logs ? `\n## ${t('Relevant log output')}\n${draft.logs}` : '',
            draft.attachEnvironment && draft.environment ? `\n## ${t('Automatically collected environment information')}\n${draft.environment}` : '',
          ].filter((part) => part !== '').join('\n')

          const copyFeedback = () => {
            if (!feedback) return
            void (async () => {
              const ok = await copyReportText(reportText(feedback))
              setFeedbackNotice(ok ? { tone: 'ok', message: t('Copied.') } : null)
            })()
          }

          const submitFeedback = () => {
            if (!feedback) return
            if (feedback.summary.trim() === '') {
              setFeedbackError(t('Please describe what happened.'))
              return
            }
            if (feedback.confirmed !== true) {
              setFeedbackError(t('Please confirm the report has no credentials before submitting.'))
              return
            }
            const issuesUrl = feedbackDiagnostics?.issuesUrl
            if (!issuesUrl) {
              setFeedbackError(t('Could not determine this plugin\'s repository, so a report cannot be opened.'))
              return
            }
            setFeedbackBusy(true)
            setFeedbackError(null)
            setFeedbackFindings(null)
            void (async () => {
              try {
                const text = reportText(feedback)
                const scan = await post('scanReport', { text })
                if ((scan.findings ?? []).length > 0) {
                  setFeedbackFindings(scan.findings)
                  setFeedbackError(format(t('This report contains what looks like a credential and was not sent: {files}'), {
                    files: scan.findings.map((finding) => `${finding.path}:${finding.line} (${finding.kind})`).join(', '),
                  }))
                  return
                }
                const { url, truncated } = buildIssueUrl({
                  issuesUrl,
                  reportType: feedback.reportType,
                  summary: feedback.summary,
                  steps: feedback.steps,
                  expected: feedback.expected,
                  logs: feedback.logs,
                  environment: feedback.environment,
                  attachEnvironment: feedback.attachEnvironment,
                })
                if (truncated) await copyReportText(text)
                const win = window.open(url, '_blank', 'noopener,noreferrer')
                if (!win) {
                  setFeedbackNotice({ tone: 'warn', message: t('The browser blocked the new tab. Use this link instead:'), url })
                  return
                }
                if (truncated) {
                  setFeedbackNotice({ tone: 'warn', message: t('The report is long; it was shortened before opening GitHub, and the full text was copied to your clipboard so you can paste it there.') })
                } else {
                  closeFeedback()
                }
              } catch (failure) {
                setFeedbackError(failure.message)
              } finally {
                setFeedbackBusy(false)
              }
            })()
          }
          const config = draft ?? status?.config ?? {
            backend: 'git',
            repoUrl: '',
            webdavUrl: '',
            webdavUsername: '',
            branch: 'main',
            autoPush: false,
            autoPull: true,
            uploadIntervalValue: 1,
            uploadIntervalUnit: 'hour',
            dataPaths: [],
          }
          // A status from a Host that predates backends carries neither field; the
          // page then reads and behaves exactly as a git configuration.
          const backend = backendOf(config.backend)
          const savedPassword = status?.config?.webdavPasswordSet === true
          const capabilities = status?.capabilities ?? {}
          const aheadBehind = capabilities.aheadBehind !== false
          const remoteHistory = capabilities.remoteHistory !== false
          const configured = (backend === 'webdav'
            ? String(config.webdavUrl ?? '')
            : String(config.repoUrl ?? '')).trim().length > 0
          // A device with nothing configured needs the fields; one that already syncs
          // does not. Before the first status answer nothing is known, so they stay folded.
          const showConnection = connectionOpen ?? (status !== null && !configured)
          // The backend names its target; the address the person configured is
          // only the fallback for a Host that does not report one yet.
          const targetText = String(status?.remoteTarget ?? '').trim()
            || String((backend === 'webdav'
              ? status?.config?.webdavUrl ?? config.webdavUrl
              : status?.config?.repoUrl ?? config.repoUrl) ?? '').trim()
          const currentEnvironment = status?.environment ?? null
          const environments = status?.environments ?? []
          const head = headLabel(status?.head)
          const pending = (status?.diff ?? []).filter((row) => row.status !== 'same')
          // An empty repository makes every local file "local only", which reads as
          // a pending deletion on a synced device. It is the opposite: nothing has
          // been uploaded yet, so the files wait to be seeded.
          const seedPending = status?.remote === true && status?.hasSnapshot === false
          /** The sentence one configured-looking target is missing for this backend. */
          const configureHint = () =>
            backend === 'webdav' ? t('Configure a WebDAV address first.') : t('Configure a remote URL first.')

          /** Save the switched draft; switching a backend itself never uploads. */
          const applyBackend = (target) =>
            act('save', async () => {
              // Before the first status answer the page does not yet know the
              // stored address or data paths; saving the placeholder draft then
              // would clear them on the Host.
              if (status === null) return { tone: 'warn', message: t('Loading…') }
              const next = { ...config, backend: target }
              await post('saveConfig', configPatch(next))
              // The draft follows only after the Host accepted the switch: a
              // refused save leaves the select on the backend that is stored.
              setDraft(next)
              discardPasswordDraft()
              return { tone: 'ok', message: t('Saved configuration.') }
            })

          /**
           * Take the reader's backend choice.
           *
           * A switch is a mode change, not a sync: it never uploads, and work
           * still waiting to be uploaded stays on this device. When the page is
           * holding such work the change asks first, so a half-finished sync is
           * not silently pointed at another backend. Picking the backend already
           * in the draft does nothing.
           */
          const chooseBackend = (next) => {
            const target = backendOf(next)
            if (target === backend) return
            if (status === null) return
            if (hasUnuploaded(status)) {
              setBackendCandidate(target)
              return
            }
            void applyBackend(target)
          }

          /** The reader confirmed the switch: change the draft and save it. */
          const confirmBackendSwitch = () => {
            const target = backendCandidate
            setBackendCandidate(null)
            if (target !== null) void applyBackend(target)
          }

          /** The reader kept the backend the draft already carries. */
          const keepBackend = () => setBackendCandidate(null)

          /** The fields, the password state, and the limits of the WebDAV backend. */
          const webdavFields = () => h(
            'div',
            { className: 'dsh-sync__stack' },
            h(
              'div',
              { className: 'dsh-sync__row' },
              h(
                'label',
                { className: 'dsh-sync__field' },
                h('span', { className: 'dsh-sync__label' }, t('WebDAV address')),
                h('input', {
                  className: 'dsh-sync__input',
                  value: String(config.webdavUrl ?? ''),
                  placeholder: 'https://dav.example.com/dsh',
                  spellCheck: false,
                  onChange: (event) => setDraft({ ...config, webdavUrl: event.target.value }),
                }),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sync__row' },
              h(
                'label',
                { className: 'dsh-sync__field' },
                h('span', { className: 'dsh-sync__label' }, t('User name')),
                h('input', {
                  className: 'dsh-sync__input',
                  value: String(config.webdavUsername ?? ''),
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: (event) => setDraft({ ...config, webdavUsername: event.target.value }),
                }),
              ),
              h(
                'label',
                { className: 'dsh-sync__field' },
                h('span', { className: 'dsh-sync__label' }, t('Password')),
                // The saved password never travels back to the page: the field
                // starts empty, and an empty field means "keep the saved one".
                h('input', {
                  className: 'dsh-sync__input',
                  type: 'password',
                  value: typeof config.webdavPassword === 'string' ? config.webdavPassword : '',
                  placeholder: savedPassword ? t('Saved; leave empty to keep it') : t('Optional; stored on this device only'),
                  autoComplete: 'new-password',
                  spellCheck: false,
                  onChange: (event) => setDraft({ ...config, webdavPassword: event.target.value }),
                }),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sync__row' },
              savedPassword
                ? h(
                    'label',
                    { className: 'dsh-sync__switch' },
                    h('input', {
                      type: 'checkbox',
                      checked: config.webdavPassword === '',
                      onChange: (event) => setDraft({ ...config, webdavPassword: event.target.checked ? '' : undefined }),
                    }),
                    t('Clear the saved password'),
                  )
                : null,
              h(
                'span',
                { className: 'dsh-sync__hint' },
                savedPassword
                  ? t('A password is saved on this device and is never shown again.')
                  : t('No password is saved on this device.'),
              ),
            ),
            h('p', { className: 'dsh-sync__hint' }, t('Each environment is a directory under the base address; credentials are stored on this device and never uploaded. The server must support PUT, PROPFIND, MKCOL, and DELETE, and self-signed certificates are not supported.')),
          )

          /** The single field the git backend needs. */
          const gitField = () => h(
            'div',
            { className: 'dsh-sync__row' },
            h(
              'label',
              { className: 'dsh-sync__field' },
              h('span', { className: 'dsh-sync__label' }, t('Remote URL')),
              h('input', {
                className: 'dsh-sync__input',
                value: String(config.repoUrl ?? ''),
                placeholder: 'git@github.com:me/dsh-config.git',
                spellCheck: false,
                onChange: (event) => setDraft({ ...config, repoUrl: event.target.value }),
              }),
            ),
          )

          React.useEffect(() => {
            if (remoteList.open && configured && currentEnvironment) void remoteList.loadVersions(remoteList.filterDraft, 1)
          }, [remoteList.open, configured, currentEnvironment?.id, refreshKey, remoteList.loadVersions])

          // The archive list reads only the archive folder, so it needs neither a
          // remote nor an environment; it reloads after every action and folder change.
          React.useEffect(() => {
            if (archiveList.open) void archiveList.loadVersions(archiveList.filterDraft, 1)
          }, [archiveList.open, refreshKey, status?.archive?.dir, archiveList.loadVersions])

          // A configured device looks for existing remote environments once, so a
          // second device sees "Work" without being told a branch name. The manual
          // button re-runs it; doing it on every refresh would fetch the whole
          // remote after each upload for no visible gain.
          React.useEffect(() => {
            if (!configured) return undefined
            let cancelled = false
            void (async () => {
              try {
                const result = await post('discoverEnvironments', {})
                if (cancelled) return
                setDiscovered({
                  loading: false,
                  error: result.ok === false ? String(result.message ?? '') : null,
                  environments: result.environments ?? [],
                  truncated: result.truncated === true,
                })
              } catch (failure) {
                if (!cancelled) setDiscovered({ loading: false, error: failure.message, environments: [] })
              }
            })()
            return () => { cancelled = true }
          }, [configured])

          /**
           * The result of the last action, shown in the card that started it, with
           * whatever consent that result still asks for.
           */
          const noticeView = () => (
            notice
              ? h(
                'div',
                { className: `dsh-sync__hint dsh-sync__${notice.tone === 'ok' ? 'ok' : notice.tone === 'warn' ? 'warn' : 'error'}` },
                h('div', null, notice.message),
                notice.confirmation
                  ? h(
                      'div',
                      { className: 'dsh-sync__confirm' },
                      notice.confirmation.willWrite.length > 0
                        ? h('div', { className: 'dsh-sync__hint' }, format(t('The download will write: {files}'), { files: notice.confirmation.willWrite.join(', ') }))
                        : null,
                      notice.confirmation.willDelete.length > 0
                        ? h('div', { className: 'dsh-sync__hint' }, format(t('The download will delete: {files}'), { files: notice.confirmation.willDelete.join(', ') }))
                        : null,
                      notice.confirmation.reason === 'compatibility' ? compatibilityDetails(notice.compatibility) : null,
                      notice.confirmation.reason === 'compatibility' && !repairExecutable(notice.repair) && !notice.repair?.runtime?.version
                        ? h(
                            'div',
                            { className: 'dsh-sync__hint dsh-sync__warn' },
                            t('No automatic repair is available. Upgrade DSH, or update or remove these plugins on the device that uploaded the configuration. To apply it unchanged, cancel and use the force option, accepting the risk.'),
                          )
                        : null,
                      (notice.confirmation.drift ?? []).length > 0
                        ? h(
                            'div',
                            { className: 'dsh-sync__hint dsh-sync__warn' },
                            format(t('This device has unsynced edits to: {files}'), {
                              files: notice.confirmation.drift.map((row) => row.file).join(', '),
                            }),
                          )
                        : null,
                      (notice.confirmation.ownConfig?.patchRows ?? 0) > 0
                        ? h('div', { className: 'dsh-sync__hint' }, format(t('{count} patch row(s) in cordis.patch.yml'), { count: notice.confirmation.ownConfig.patchRows }))
                        : null,
                      (notice.confirmation.ownConfig?.extraDependencies?.length ?? 0) > 0
                        ? h('div', { className: 'dsh-sync__hint' }, format(t('Plugins this device has and the repository does not: {files}'), { files: notice.confirmation.ownConfig.extraDependencies.join(', ') }))
                        : null,
                      h(
                        'div',
                        { className: 'dsh-sync__row', style: { marginTop: 4 } },
                        h(
                          'button',
                          {
                            className: 'dsh-sync__button dsh-sync__button--primary',
                            type: 'button',
                            disabled: busy !== null,
                            onClick: () => (
                              notice.confirmation.reason === 'compatibility' ? download(true, true) : download(true)
                            ),
                          },
                          notice.confirmation.reason === 'compatibility' ? t('Download anyway') : t('Overwrite and apply'),
                        ),
                        notice.confirmation.reason === 'compatibility' && notice.repair
                          ? h(
                              'button',
                              {
                                className: 'dsh-sync__button dsh-sync__button--secondary',
                                type: 'button',
                                disabled: busy !== null,
                                onClick: () => openRepair({ source: 'download', drift: notice.confirmation.drift }, notice),
                              },
                              t('Review repairs…'),
                            )
                          : null,
                        h(
                          'button',
                          { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => setNotice(null) },
                          t('Cancel'),
                        ),
                      ),
                    )
                  : null,
                notice.rollbackConfirm
                  ? h(
                      'div',
                      { className: 'dsh-sync__confirm' },
                      h('div', { className: 'dsh-sync__hint' }, t('Rolling back now undoes those later changes too.')),
                      h(
                        'div',
                        { className: 'dsh-sync__row', style: { marginTop: 4 } },
                        h(
                          'button',
                          {
                            className: 'dsh-sync__button dsh-sync__button--primary',
                            type: 'button',
                            disabled: busy !== null,
                            onClick: () => rollback(notice.rollbackConfirm.stack, true),
                          },
                          t('Roll back anyway'),
                        ),
                        h(
                          'button',
                          { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => setNotice(null) },
                          t('Cancel'),
                        ),
                      ),
                    )
                  : null,
                notice.compatibility
                  && !notice.confirmation
                  && ((notice.compatibility.reasons ?? []).length > 0 || (notice.compatibility.unresolved ?? []).length > 0)
                  ? h('div', { className: 'dsh-sync__confirm' }, compatibilityDetails(notice.compatibility))
                  : null,
                notice.restartRequired
                  ? h(
                      'div',
                      { className: 'dsh-sync__hint', style: { marginTop: 8 } },
                      h('strong', null, `${t('Restart required')}: `),
                      format(t('Run `dsh {profile}` again (or restart the desktop app) to load the downloaded configuration.'), {
                        profile: status?.profile ?? 'web',
                      }),
                    )
                  : null,
                notice.backupDir
                  ? h('div', { className: 'dsh-sync__hint', style: { marginTop: 6 } }, format(notice.card === 'archive' ? t('A backup taken before the restore is kept at {path}.') : t('A backup taken before the download is kept at {path}.'), { path: notice.backupDir }))
                  : null,
                notice.removed?.length
                  ? h(
                      'div',
                      { className: 'dsh-sync__hint', style: { marginTop: 6 } },
                      notice.mode === 'restore'
                        ? format(t('This version does not carry these files, so they were removed: {files}'), {
                            files: notice.removed.join(', '),
                          })
                        : format(
                            notice.removed.length === 1
                              ? t('The download deleted this file, which the repository does not carry: {files}')
                              : t('The download removed these files, which the repository does not carry: {files}'),
                            { files: notice.removed.join(', ') },
                          ),
                    )
                  : null,
                notice.restored?.length
                  ? h('div', { className: 'dsh-sync__hint', style: { marginTop: 6 } }, format(t('Restored: {files}'), { files: notice.restored.join(', ') }))
                  : null,
                notice.removedAgain?.length
                  ? h('div', { className: 'dsh-sync__hint', style: { marginTop: 6 } }, format(t('Deleted again: {files}'), { files: notice.removedAgain.join(', ') }))
                  : null,
                notice.installFailure ? renderInstallFailure(notice.installFailure) : null,
                notice.install
                  ? h(
                      'div',
                      { className: `dsh-sync__hint ${notice.install.ok ? 'dsh-sync__ok' : 'dsh-sync__error'}`, style: { marginTop: 6 } },
                      notice.install.ok
                        ? t('Packages installed.')
                        : format(t('The package install failed: {log}'), { log: String(notice.install.log ?? '').slice(-400) }),
                      (notice.install.incompatible ?? []).length > 0
                        ? h('div', null, t('The installer still found incompatible plugins:'), h('pre', null, notice.install.incompatible.map(incompatibleLine).join('\n')))
                        : null,
                    )
                  : null,
                notice.remaining > 0
                  ? h('div', { className: 'dsh-sync__hint', style: { marginTop: 6 } }, format(t('{count} earlier rollback point(s) remain available.'), { count: notice.remaining }))
                  : null,
                notice.notes?.length
                  ? h('details', { className: 'dsh-sync__details', style: { marginTop: 8 } }, h('summary', null, t('Notes')), h('pre', null, notice.notes.join('\n')))
                  : null,
                notice.conflicts?.length
                  ? h('details', { className: 'dsh-sync__details', style: { marginTop: 8 } }, h('summary', null, t('Conflicts')), h('pre', null, notice.conflicts.join('\n')))
                  : null,
                notice.findings?.length
                  ? h(
                      'details',
                      { className: 'dsh-sync__details', style: { marginTop: 8 } },
                      h('summary', null, t('Findings')),
                      h('pre', null, notice.findings.map((finding) => `${finding.path}:${finding.line} ${finding.kind} ${finding.preview}`).join('\n')),
                    )
                  : null,
              )
              : null
          )

          /**
           * One folded version list: the toggle, the filters, the rows and the pager.
           * Remote sync and the archive folder render the same panel over their own
           * list, so both page, filter, diff and restore the same way.
           *
           * @param {ReturnType<typeof useVersionList>} list
           * @param {'remote' | 'archive'} source
           * @param {{ ready: boolean, readyHint?: string, readyWarn?: boolean, foldHint: string, intro: string,
           *   note?: string | null, rowLabel: (version: any) => string, rowDetail?: (version: any) => any }} options
           */
          const versionPanel = (list, source, options) => [
          // The version list is a lookup, not a status: it stays folded, and
          // nothing is read from the Host until the reader opens it.
          h(
            'div',
            { className: 'dsh-sync__row dsh-sync__row--between' },
            h(
              'span',
              { className: 'dsh-sync__hint' },
              options.foldHint,
            ),
            h(
              'button',
              {
                className: 'dsh-sync__button dsh-sync__button--secondary',
                type: 'button',
                'aria-expanded': list.open,
                onClick: () => list.setOpen(!list.open),
              },
              list.open ? t('Hide version history') : t('View version history'),
            ),
          ),
          list.open
            ? h(
                'div',
                { className: 'dsh-sync__stack' },
                h(
                  'div',
                  { className: 'dsh-sync__row dsh-sync__row--between' },
                  h(
                    'p',
                    { className: 'dsh-sync__hint' },
                    options.intro,
                  ),
                  iconAction({
                    icon: 'refresh',
                    label: list.loading ? t('Loading versions…') : t('Refresh'),
                    busy: list.loading,
                    align: 'end',
                    disabled: busy !== null || !options.ready,
                    onClick: () => { void list.loadVersions(list.filterApplied ?? EMPTY_FILTER, list.page) },
                  }),
                ),
                options.note ? h('p', { className: 'dsh-sync__hint' }, options.note) : null,
                h(
                  'div',
                  { className: 'dsh-sync__row' },
                  h(
                    'label',
                    { className: 'dsh-sync__field dsh-sync__field--day' },
                    h('span', { className: 'dsh-sync__label' }, t('From day')),
                    h('input', {
                      className: 'dsh-sync__input',
                      type: 'date',
                      value: list.filterDraft.from,
                      max: list.filterDraft.to === '' ? undefined : list.filterDraft.to,
                      disabled: !options.ready || list.loading,
                      onChange: (event) => list.setFilterDraft({ ...list.filterDraft, from: event.target.value }),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-sync__field dsh-sync__field--day' },
                    h('span', { className: 'dsh-sync__label' }, t('To day')),
                    h('input', {
                      className: 'dsh-sync__input',
                      type: 'date',
                      value: list.filterDraft.to,
                      min: list.filterDraft.from === '' ? undefined : list.filterDraft.from,
                      disabled: !options.ready || list.loading,
                      onChange: (event) => list.setFilterDraft({ ...list.filterDraft, to: event.target.value }),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'dsh-sync__row' },
                    h('span', { className: 'dsh-sync__label' }, t('Plugin compatibility')),
                    VERSION_STATUSES.map((status) =>
                      h(
                        'label',
                        { className: 'dsh-sync__switch', key: status },
                        h('input', {
                          type: 'checkbox',
                          checked: list.filterDraft.compatibility.includes(status),
                          disabled: !options.ready || list.loading,
                          onChange: (event) => list.setFilterDraft({
                            ...list.filterDraft,
                            compatibility: event.target.checked
                              ? [...list.filterDraft.compatibility, status]
                              : list.filterDraft.compatibility.filter((entry) => entry !== status),
                          }),
                        }),
                        compatibilityLabel(status),
                      ),
                    ),
                  ),
                  iconAction({
                    icon: 'filter',
                    label: t('Filter'),
                    disabled: busy !== null || !options.ready || list.loading,
                    onClick: () => { void list.loadVersions(list.filterDraft, 1) },
                  }),
                  iconAction({
                    icon: 'clear',
                    label: t('All versions'),
                    align: 'end',
                    disabled: busy !== null || !options.ready || list.loading || isEmptyFilter(list.filterDraft),
                    onClick: () => {
                      list.setFilterDraft(EMPTY_FILTER)
                      void list.loadVersions(EMPTY_FILTER, 1)
                    },
                  }),
                ),
                list.error ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, list.error) : null,
                filterText(list.filterApplied) ? h('p', { className: 'dsh-sync__hint' }, filterText(list.filterApplied)) : null,
                list.scanLimited && list.filterApplied !== null && list.filterApplied.compatibility.length > 0
                  ? h(
                      'p',
                      { className: 'dsh-sync__hint dsh-sync__warn' },
                      format(t('Only the newest {count} versions were examined; older ones may match.'), { count: list.scanned }),
                    )
                  : null,
                !options.ready
                  ? h('p', { className: 'dsh-sync__hint' + (options.readyWarn ? ' dsh-sync__warn' : '') }, options.readyHint)
                  : list.versions === null || list.loading
                    ? h('p', { className: 'dsh-sync__hint' }, t('Loading versions…'))
                    : (list.versions ?? []).length === 0
                      ? h(
                          'p',
                          { className: 'dsh-sync__hint' },
                          list.page > 1
                            ? t('No versions on this page.')
                            : list.filterApplied
                              ? t('No versions match this filter.')
                              : t('No versions yet.'),
                        )
                      : h(
                          'ul',
                          { className: 'dsh-sync__list' },
                          list.versions.map((version) => {
                            const compatibility = version.compatibility
                            return h(
                              'li',
                              { className: 'dsh-sync__item', key: version.id ?? version.hash },
                              h(
                                'div',
                                { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                                h(
                                  'div',
                                  null,
                                  h('span', { className: 'dsh-sync__path' }, options.rowLabel(version)),
                                  h(
                                    'span',
                                    { className: compatibilityClass(compatibility?.status), style: { marginLeft: 8 } },
                                    compatibilityLabel(compatibility?.status),
                                  ),
                                ),
                                options.rowDetail ? options.rowDetail(version) : null,
                                compatibility && compatibility.status !== 'ok'
                                  ? compatibilityDetails(compatibility)
                                  : null,
                              ),
                              h(
                                'div',
                                { className: 'dsh-sync__item-actions' },
                                iconAction({
                                  icon: 'diff',
                                  label: t('View diff'),
                                  plain: true,
                                  disabled: busy !== null,
                                  onClick: () => { void showDiff(version, source) },
                                }),
                                iconAction({
                                  icon: 'restore',
                                  label: busy === 'restore-preview' ? t('Loading…') : t('Restore'),
                                  plain: true,
                                  align: 'end',
                                  disabled: busy !== null,
                                  onClick: () => { void previewRestore(version, source) },
                                }),
                              ),
                            )
                          }),
                        ),
                list.page > 1 || (list.more && (list.versions ?? []).length > 0)
                  ? h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between', style: { marginTop: 8 } },
                      iconAction({
                        icon: 'previous',
                        label: t('Previous page'),
                        disabled: busy !== null || list.loading || list.page <= 1,
                        onClick: () => { void list.loadVersions(list.filterApplied ?? EMPTY_FILTER, list.page - 1) },
                      }),
                      h(
                        'span',
                        { className: 'dsh-sync__hint' },
                        format(t('Page {page} · {count} per page'), { page: list.page, count: VERSION_PAGE_SIZE }),
                      ),
                      iconAction({
                        icon: 'next',
                        label: t('Next page'),
                        align: 'end',
                        disabled: busy !== null || list.loading || !list.more,
                        onClick: () => { void list.loadVersions(list.filterApplied ?? EMPTY_FILTER, list.page + 1) },
                      }),
                    )
                  : null,
              )
            : null,
          ]

          return h(
            'div',
            { className: 'dsh-sync' },
            h('style', { key: 'css' }, CSS),
            h(
              'div',
              { className: 'dsh-sync__page' },
              h(
                'div',
                { className: 'dsh-sync__page-head' },
                h(
                  'div',
                  { className: 'dsh-sync__title-row' },
                  h('h2', { className: 'dsh-sync__page-title' }, t('Settings sync')),
                  repositoryLink(),
                ),
                h(
                  'button',
                  { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: openFeedback },
                  t('Report a problem'),
                ),
              ),
              h('p', { className: 'dsh-sync__page-hint' }, t('Back up and restore this profile through a git repository or a WebDAV server.')),
              h('p', { className: 'dsh-sync__page-hint' }, t('This page syncs the profile configuration (package.json, cordis.patch.yml, pnpm-lock.yaml, pnpm-workspace.yaml) plus the plugin data paths you add below. Everything else stays on this device.')),
            ),
            h(
              'div',
              { className: 'dsh-sync__group-head' },
              h(
                'h3',
                { className: 'dsh-sync__group-title' },
                t('Environment'),
                h(
                  'span',
                  { className: 'dsh-sync__help-anchor' },
                  h(
                    'button',
                    {
                      className: 'dsh-sync__help',
                      type: 'button',
                      'aria-label': t('About environments'),
                      'aria-expanded': envHelpOpen,
                      'aria-describedby': 'dsh-sync-environment-help',
                      onClick: () => setEnvHelpOpen((open) => !open),
                    },
                    '?',
                  ),
                  // Hover opens this bubble through CSS; a click pins it open with
                  // `data-open`. One bubble, so both paths look identical.
                  h(
                    'div',
                    {
                      className: 'dsh-sync__tooltip',
                      id: 'dsh-sync-environment-help',
                      role: 'tooltip',
                      'data-open': envHelpOpen,
                    },
                    h('p', null, t('Each environment keeps its own snapshots, history, rollback points, pending changes, and automatic-upload timer.')),
                    h('p', null, t('One branch per environment in the same repository: logical separation, not access control, so whoever can read the repository can read every environment.')),
                    h('p', null, t('Names are free text (Chinese is fine) and unique on this device; when an environment is created you either name its branch or let one be derived, and that branch belongs to that environment only.')),
                  ),
                ),
              ),
              h(
                'span',
                { className: 'dsh-sync__chip' },
                currentEnvironment
                  ? t(currentEnvironment.default ? 'Default' : 'Active')
                  : t('None selected'),
              ),
            ),
            h(
              'section',
              { className: 'dsh-sync__card' },
              currentEnvironment
                ? null
                : h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('Select an environment first.')),
              h(
                'div',
                { className: 'dsh-sync__row' },
                h(
                  'label',
                  { className: 'dsh-sync__field' },
                  h('span', { className: 'dsh-sync__label' }, t('Current environment')),
                  h(
                    'select',
                    {
                      className: 'dsh-sync__select',
                      value: currentEnvironment?.id ?? '',
                      disabled: busy !== null,
                      onChange: (event) => {
                        const id = event.target.value
                        if (id !== '' && id !== currentEnvironment?.id) void switchTo(id)
                      },
                    },
                    h('option', { value: '', disabled: true }, t('Select an environment…')),
                    environments.map((environment) =>
                      h('option', { key: environment.id, value: environment.id }, environmentLabel(environment) + ' · ' + environment.branch),
                    ),
                  ),
                ),
              ),
              h(
                'details',
                { className: 'dsh-sync__details' },
                h(
                  'summary',
                  { className: 'dsh-sync__summary' },
                  h('span', { className: 'dsh-sync__summary-text' }, t('Environments on the remote')),
                  iconAction({
                    icon: 'refresh',
                    label: discovered?.loading === true ? t('Looking for environments…') : t('Find environments'),
                    busy: discovered?.loading === true,
                    disabled: busy !== null || !configured,
                    plain: true,
                    onClick: (event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      void findEnvironments()
                    },
                  }),
                ),
                !configured ? h('p', { className: 'dsh-sync__hint' }, configureHint()) : null,
                discovered?.error ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, discovered.error) : null,
                discovered && discovered.loading !== true && (discovered.environments ?? []).length === 0 && configured
                  ? h('p', { className: 'dsh-sync__hint' }, t('No environment was found on the remote.'))
                  : null,
                (discovered?.environments ?? []).length > 0
                  ? h(
                      'ul',
                      { className: 'dsh-sync__list', style: { marginTop: 6 } },
                      discovered.environments.map((entry) => {
                        // A row whose published name already exists here cannot be
                        // registered: the engine refuses it, and the page says so
                        // before the button is pressed instead of after.
                        const blocked = entry.known !== true && entry.nameConflict === true
                        const refusal = blocked
                          ? format(t('This device already has an environment named {name}; rename it before joining.'), { name: entry.name })
                          : null
                        const failure = joinError?.branch === entry.branch ? joinError.message : null
                        const ahead = Number(entry.ahead ?? 0)
                        const behind = Number(entry.behind ?? 0)
                        // The engine sends these only where a commit comparison
                        // exists (the git backend); WebDAV rows carry neither.
                        const deltaLabel = entry.ahead === undefined && entry.behind === undefined
                          ? null
                          : format(t('{ahead} version(s) to upload, {behind} version(s) to download'), { ahead, behind })
                        return h(
                          'li',
                          { className: 'dsh-sync__item dsh-sync__item--stacked', key: entry.branch },
                          h(
                            'div',
                            { className: 'dsh-sync__item-row' },
                            h(
                              'span',
                              null,
                              h('span', { className: 'dsh-sync__path' }, environmentLabel(entry)),
                              h('span', { className: 'dsh-sync__hint', style: { marginLeft: 8 } }, entry.branch),
                              deltaLabel !== null && (ahead > 0 || behind > 0)
                                ? h(
                                    'span',
                                    { className: 'dsh-sync__delta', role: 'img', 'aria-label': deltaLabel, title: deltaLabel },
                                    ahead > 0 ? h('span', null, '↑' + ahead) : null,
                                    behind > 0 ? h('span', null, '↓' + behind) : null,
                                  )
                                : null,
                            ),
                            h(
                              'span',
                              { className: 'dsh-sync__item-actions' },
                              entry.known
                                ? h(
                                    'span',
                                    {
                                      className: 'dsh-sync__mark dsh-sync__mark--ok',
                                      role: 'img',
                                      title: t('Already added'),
                                      'aria-label': t('Already added'),
                                    },
                                    rowIcon('joined'),
                                  )
                                : blocked
                                  ? h(
                                      'span',
                                      {
                                        className: 'dsh-sync__mark dsh-sync__mark--blocked',
                                        role: 'img',
                                        title: refusal,
                                        'aria-label': refusal,
                                      },
                                      rowIcon('blocked'),
                                    )
                                  : h(
                                      'button',
                                      {
                                        className: 'dsh-sync__icon-button',
                                        type: 'button',
                                        disabled: busy !== null,
                                        title: t('Join'),
                                        'aria-label': format(t('Join {name}'), { name: environmentLabel(entry) }),
                                        onClick: () => { void joinEnvironment(entry.branch) },
                                      },
                                      rowIcon('join'),
                                    ),
                              h(
                                'button',
                                {
                                  className: 'dsh-sync__icon-button dsh-sync__icon-button--danger',
                                  type: 'button',
                                  disabled: busy !== null,
                                  title: format(t('Delete {name}'), { name: environmentLabel(entry) }),
                                  'aria-label': format(t('Delete {name}'), { name: environmentLabel(entry) }),
                                  onClick: () => openDelete(entry),
                                },
                                rowIcon('delete'),
                              ),
                            ),
                          ),
                          failure === null
                            ? null
                            : h('p', { className: 'dsh-sync__hint dsh-sync__error', style: { margin: 0 } }, failure),
                        )
                      }),
                    )
                  : null,
                (discovered?.environments ?? []).some((entry) => Number(entry.ahead ?? 0) + Number(entry.behind ?? 0) > 0)
                  ? h(
                      'p',
                      { className: 'dsh-sync__hint', style: { marginTop: 6 } },
                      t('↑ versions to upload · ↓ versions to download'),
                    )
                  : null,
                h(
                  'p',
                  { className: 'dsh-sync__hint', style: { marginTop: 6 } },
                  t('A remote branch with no snapshot of this profile is not listed.'),
                ),
              ),
              // The select above is the only control that switches channels;
              // creating and renaming only change the list it offers.
              h(
                'div',
                { className: 'dsh-sync__row' },
                currentEnvironment
                  ? iconAction({
                      icon: 'rename',
                      label: t('Rename environment'),
                      expanded: renameOpen,
                      disabled: busy !== null,
                      onClick: () => {
                        setRenameName(String(currentEnvironment.name ?? ''))
                        setRenameOpen((open) => !open)
                      },
                    })
                  : null,
                iconAction({
                  icon: 'create',
                  label: t('Create environment'),
                  disabled: busy !== null,
                  onClick: openCreate,
                }),
              ),
              renameOpen && currentEnvironment
                ? h(
                    'div',
                    { className: 'dsh-sync__confirm' },
                    h('p', { className: 'dsh-sync__hint' }, t('The display name only; the branch and its history stay as they are.')),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h('input', {
                        className: 'dsh-sync__input',
                        value: renameName,
                        spellCheck: false,
                        onChange: (event) => setRenameName(event.target.value),
                      }),
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--secondary',
                          type: 'button',
                          disabled: busy !== null || renameName.trim() === '',
                          onClick: renameEnvironment,
                        },
                        t('Rename'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: () => setRenameOpen(false) },
                        t('Cancel'),
                      ),
                    ),
                  )
                : null,
            ),
            h(
              'div',
              { className: 'dsh-sync__group-head' },
              h('h3', { className: 'dsh-sync__group-title' }, t('Remote sync')),
              // Nothing until the first status answer, so a configured remote never
              // flashes as unconfigured while the page loads.
              status === null ? null : stateMark({ ok: Boolean(status.remote), label: status.remote ? t('Configured') : t('Not configured') }),
            ),
            h(
              'section',
              { className: 'dsh-sync__card' },
              // Where snapshots go, with the connection fields folded behind it:
              // they are set once, and the status below is what a person reads.
              h(
                'div',
                { className: 'dsh-sync__row dsh-sync__row--between' },
                h('span', { className: 'dsh-sync__label' }, t('Sync target')),
                h(
                  'span',
                  { className: 'dsh-sync__row' },
                  h('span', { className: 'dsh-sync__chip' }, backendLabel(backend)),
                  h(
                    'span',
                    { className: 'dsh-sync__path', style: { overflowWrap: 'anywhere' } },
                    targetText === '' ? t('Not configured') : targetText,
                  ),
                  iconAction({
                    icon: 'settings',
                    label: showConnection ? t('Hide connection settings') : t('Connection settings'),
                    expanded: showConnection,
                    align: 'end',
                    onClick: () => setConnectionOpen(!showConnection),
                  }),
                ),
              ),
              showConnection
                ? h(
                    'div',
                    { className: 'dsh-sync__stack' },
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'label',
                        { className: 'dsh-sync__field' },
                        h('span', { className: 'dsh-sync__label' }, t('Sync backend')),
                        h(
                          'select',
                          {
                            className: 'dsh-sync__select',
                            value: backend,
                            disabled: busy !== null || status === null,
                            onChange: (event) => chooseBackend(event.target.value),
                          },
                          h('option', { value: 'git' }, t('Git repository')),
                          h('option', { value: 'webdav' }, t('WebDAV')),
                        ),
                      ),
                    ),
                    backend === 'webdav' ? webdavFields() : gitField(),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'label',
                        { className: 'dsh-sync__switch' },
                        h('input', {
                          type: 'checkbox',
                          checked: config.autoPush === true,
                          onChange: (event) => setDraft({ ...config, autoPush: event.target.checked }),
                        }),
                        t('Automatic upload'),
                      ),
                      h(
                        'label',
                        { className: 'dsh-sync__switch' },
                        h('input', {
                          type: 'checkbox',
                          checked: config.autoPull !== false,
                          onChange: (event) => setDraft({ ...config, autoPull: event.target.checked }),
                        }),
                        t('Check on startup'),
                      ),
                      h(
                        'label',
                        { className: 'dsh-sync__switch' },
                        t('Upload interval'),
                        h('input', {
                          className: 'dsh-sync__input',
                          style: { width: 64 },
                          type: 'number',
                          min: 1,
                          step: 1,
                          value: config.uploadIntervalValue ?? 1,
                          // An empty field while typing stays empty; the engine clamps
                          // whatever reaches it to the supported range on save.
                          onChange: (event) =>
                            setDraft({
                              ...config,
                              uploadIntervalValue:
                                event.target.value === '' ? '' : Math.trunc(Number(event.target.value)),
                            }),
                        }),
                        h(
                          'select',
                          {
                            className: 'dsh-sync__select',
                            value: config.uploadIntervalUnit ?? 'hour',
                            onChange: (event) => setDraft({ ...config, uploadIntervalUnit: event.target.value }),
                          },
                          h('option', { value: 'hour' }, t('hours')),
                          h('option', { value: 'day' }, t('days')),
                        ),
                      ),
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--secondary',
                          type: 'button',
                          disabled: busy !== null || status === null,
                          onClick: saveConfig,
                        },
                        t('Save'),
                      ),
                    ),
                    h('p', { className: 'dsh-sync__hint' }, t('A change on this device is uploaded once the interval has passed.')),
                  )
                : null,
              status === null
                ? h('p', { className: 'dsh-sync__hint' }, busy === null && error ? t('The settings API is unavailable. Reload the page after the Host finishes starting.') : t('Loading…'))
                : h(
                    'div',
                    { className: 'dsh-sync__stack' },
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('span', { className: 'dsh-sync__label' }, t('Branch head')),
                      h(
                        'span',
                        {
                          className: 'dsh-sync__path',
                          title: head.truncated ? head.full : undefined,
                          style: head.truncated ? { cursor: 'help' } : undefined,
                        },
                        status.head ? head.text : t('No commits yet'),
                      ),
                    ),
                    status.compatibility
                      ? h(
                          'div',
                          { className: 'dsh-sync__row dsh-sync__row--between' },
                          h('span', { className: 'dsh-sync__label' }, t('Plugin compatibility')),
                          h(
                            'span',
                            { className: compatibilityClass(status.compatibility.status) },
                            compatibilityLabel(status.compatibility.status),
                          ),
                        )
                      : null,
                    status.compatibility?.status === 'conflict'
                      ? h(
                          'div',
                          { className: 'dsh-sync__confirm' },
                          h(
                            'p',
                            { className: 'dsh-sync__hint dsh-sync__error' },
                            format(t('This repository configuration has plugin conflicts with this DSH ({version}).'), {
                              version: status.compatibility.runtimeVersion ?? '',
                            }),
                          ),
                          compatibilityDetails(status.compatibility),
                        )
                      : status.compatibility?.status === 'unknown'
                        ? h(
                            'p',
                            { className: 'dsh-sync__hint' },
                            t('The plugin compatibility of this repository cannot be verified on this device.'),
                          )
                        : null,
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('span', { className: 'dsh-sync__label' }, t('Pending changes')),
                      h(
                        'span',
                        { className: 'dsh-sync__value' },
                        !currentEnvironment
                          ? t('Select an environment first.')
                          : !configured
                          ? configureHint()
                          : seedPending
                          ? t('The repository has no configuration yet; upload seeds it.')
                          : pending.length === 0
                          ? t('Nothing pending')
                          : `${format(t('{count} file(s) differ from the repository'), { count: pending.length })}`
                            + (!seedPending && pending.filter((row) => row.status === 'local-only').length > 0
                              ? ` · ${format(t('{count} will be deleted'), { count: pending.filter((row) => row.status === 'local-only').length })}`
                              : '')
                            + (status.remote && aheadBehind ? ` · ${format(t('Ahead {ahead} · behind {behind}'), { ahead: status.ahead ?? 0, behind: status.behind ?? 0 })}` : ''),
                      ),
                    ),
                    status.rollback
                      ? h(
                          'div',
                          { className: 'dsh-sync__row dsh-sync__row--between' },
                          h('span', { className: 'dsh-sync__label' }, t('Rollback point')),
                          h('span', { className: 'dsh-sync__path' }, formatTime(status.rollback.createdAt)),
                        )
                      : null,
                    configured && pending.length > 0
                      ? h(
                          'div',
                          { style: { marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 } },
                          // Above the list: the diff is reachable without scrolling
                          // past every pending file, and still before the download.
                          seedPending
                            ? null
                            : h(
                                'div',
                                { className: 'dsh-sync__row' },
                                iconAction({
                                  icon: 'diff',
                                  label: t('View diff'),
                                  disabled: busy !== null,
                                  onClick: () => { void showPendingDiff() },
                                }),
                              ),
                          h(
                            'ul',
                            { className: 'dsh-sync__list' },
                            pending.map((row) =>
                              h(
                                'li',
                                { className: 'dsh-sync__item', key: row.file },
                                h('span', { className: 'dsh-sync__path' }, row.file),
                                h('span', { className: 'dsh-sync__chip' }, t(seedPending ? 'will upload' : row.status === 'local-only' ? 'will delete' : 'will write')),
                              ),
                            ),
                          ),
                        )
                      : null,
                  ),
              h(
                'p',
                { className: 'dsh-sync__hint' },
                currentEnvironment
                  ? format(t('Uploads and downloads apply to {name} ({branch}).'), { name: environmentLabel(currentEnvironment), branch: currentEnvironment.branch })
                  : t('Create an environment to start syncing.'),
              ),
              // The sync actions are icons with their name in a tooltip: the line above
              // already names the target, so the buttons need not repeat it in words.
              h(
                'div',
                { className: 'dsh-sync__row' },
                iconAction({
                  icon: 'check',
                  label: busy === 'check' ? t('Checking…') : t('Check'),
                  busy: busy === 'check',
                  disabled: busy !== null || !configured || !currentEnvironment,
                  onClick: check,
                }),
                iconAction({
                  icon: 'upload',
                  label: busy === 'upload'
                    ? t('Uploading…')
                    : currentEnvironment
                      ? format(t('Upload to {name}'), { name: environmentLabel(currentEnvironment) })
                      : t('Upload'),
                  busy: busy === 'upload',
                  disabled: busy !== null || !configured || !currentEnvironment,
                  onClick: upload,
                }),
                iconAction({
                  icon: 'download',
                  tone: 'primary',
                  label: busy === 'download' ? t('Downloading…') : t('Download and apply'),
                  busy: busy === 'download',
                  disabled: busy !== null || !configured || !currentEnvironment,
                  onClick: () => download(false),
                }),
                h('span', { className: 'dsh-sync__divider', 'aria-hidden': 'true' }),
                iconAction({
                  icon: 'rollback',
                  label: busy === 'rollback' ? t('Rolling back…') : t('Roll back'),
                  hint: status?.rollback
                    ? format(t('A backup taken before the download is kept at {path}.'), { path: status.rollback.dir })
                    : t('No rollback point'),
                  busy: busy === 'rollback',
                  disabled: busy !== null || status?.rollback === undefined,
                  onClick: () => rollback('remote'),
                }),
              ),
              status?.synced === false && status?.ownConfig?.hasOwn === true
                ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('This device has its own configuration; the first download asks before replacing it.'))
                : null,
              notice?.card !== 'archive' ? noticeView() : null,
              error && notice?.card !== 'archive' ? h('div', { className: 'dsh-sync__hint dsh-sync__error' }, error) : null,
              // The version list is a lookup, not a status: it stays folded, and
              // nothing is read from the Host until the reader opens it.
              ...versionPanel(remoteList, 'remote', {
                ready: configured && Boolean(currentEnvironment),
                readyHint: !configured ? configureHint() : t('Select an environment first.'),
                readyWarn: configured,
                foldHint: currentEnvironment
                  ? format(t('Versions of {name} ({branch}).'), { name: environmentLabel(currentEnvironment), branch: currentEnvironment.branch })
                  : t('Every upload is a version.'),
                intro: t('Every upload is a version. Restoring one writes its configuration to this device; the current configuration is backed up first.'),
                note: remoteHistory ? null : t('History comes from this device\'s own sync records; a version another device uploaded appears only after you check or download it.'),
                rowLabel: (version) => formatTime(version.at) + ' · ' + version.short,
              }),
            ),
            h(
              'div',
              { className: 'dsh-sync__group-head' },
              h('h3', { className: 'dsh-sync__group-title' }, t('Portable archive')),
            ),
            h(
              'section',
              { className: 'dsh-sync__card' },
              h('p', { className: 'dsh-sync__hint' }, t('Each .zip in the archive folder is one version of this device\'s configuration. It is kept apart from remote sync: exporting, loading and restoring never touch the repository or its history.')),
              h('span', { className: 'dsh-sync__label' }, t('Archive folder')),
              // The path takes the row and wraps inside it, so the picker icon stays
              // on the same line however long the folder is.
              h(
                'div',
                { className: 'dsh-sync__row', style: { flexWrap: 'nowrap', alignItems: 'center' } },
                h('span', { className: 'dsh-sync__path', title: status?.archive?.dir ?? '', style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, status?.archive?.dir ?? '…'),
                iconAction({
                  icon: 'browse',
                  label: t('Choose the archive folder'),
                  align: 'end',
                  disabled: busy !== null || status === null,
                  onClick: () => { void openFsPicker('dir', status?.archive?.dir) },
                }),
              ),
              h(
                'div',
                { className: 'dsh-sync__row' },
                iconAction({
                  icon: 'export',
                  label: busy === 'export-archive' ? t('Exporting…') : t('Export archive'),
                  busy: busy === 'export-archive',
                  disabled: busy !== null || !currentEnvironment,
                  onClick: exportArchive,
                }),
                iconAction({
                  icon: 'load',
                  label: busy === 'load-archive' ? t('Loading…') : t('Load a zip'),
                  hint: t('Copies a .zip into the archive folder; nothing is applied.'),
                  busy: busy === 'load-archive',
                  disabled: busy !== null || status === null,
                  onClick: () => { void openFsPicker('zip', '') },
                }),
                h('span', { className: 'dsh-sync__divider', 'aria-hidden': 'true' }),
                iconAction({
                  icon: 'rollback',
                  label: busy === 'archive-rollback' ? t('Rolling back…') : t('Roll back the archive restore'),
                  hint: status?.archive?.rollback
                    ? format(t('Undoes the archive restore from {at}.'), { at: formatTime(status.archive.rollback.createdAt) })
                    : t('No rollback point'),
                  busy: busy === 'archive-rollback',
                  align: 'end',
                  disabled: busy !== null || status?.archive?.rollback === undefined,
                  onClick: () => rollback('archive'),
                }),
              ),
              notice?.card === 'archive' ? noticeView() : null,
              error && notice?.card === 'archive' ? h('div', { className: 'dsh-sync__hint dsh-sync__error' }, error) : null,
              ...versionPanel(archiveList, 'archive', {
                ready: true,
                foldHint: t('Every export or loaded zip is a version.'),
                intro: t('Restoring an archive writes it to this device; the current configuration is backed up first and the archive rollback undoes it.'),
                note: archiveList.skipped && (archiveList.skipped.foreign > 0 || archiveList.skipped.corrupt > 0)
                  ? format(t('Not listed: {foreign} archive(s) of another profile, {corrupt} unreadable file(s).'), archiveList.skipped)
                  : null,
                rowLabel: (version) => formatTime(version.at) + ' · ' + environmentArchiveLabel(version),
                rowDetail: (version) => h('span', { className: 'dsh-sync__hint', title: version.id }, version.id),
              }),
            ),
            h(
              'div',
              { className: 'dsh-sync__group-head' },
              h('h3', { className: 'dsh-sync__group-title' }, t('Plugin data')),
            ),
            h(
              'section',
              { className: 'dsh-sync__card' },
              // The browse action sits with the hint, above the list: a long
              // data-path list must never push it out of sight.
              h(
                'div',
                { className: 'dsh-sync__row dsh-sync__row--between' },
                h('p', { className: 'dsh-sync__hint' }, t('Files and folders under the Harness home that plugins keep their own settings in.')),
                iconAction({
                  icon: 'browse',
                  label: t('Browse…'),
                  disabled: busy !== null,
                  onClick: openPicker,
                }),
              ),
              (status?.dataPaths ?? []).length === 0
                ? h('p', { className: 'dsh-sync__hint' }, t('No data paths yet.'))
                : h(
                    'ul',
                    { className: 'dsh-sync__list' },
                    (status?.dataPaths ?? []).map((row) =>
                      h(
                        'li',
                        { className: 'dsh-sync__item', key: row.key },
                        h(
                          'span',
                          null,
                          h('span', { className: 'dsh-sync__path' }, row.key),
                          h(
                            'span',
                            { className: 'dsh-sync__chip', style: { marginLeft: 8 } },
                            row.exists === false
                              ? t('local-only')
                              : row.kind === 'directory'
                                ? format(t('{size} in {count} file(s)'), { size: formatBytes(row.bytes ?? 0), count: row.files ?? 0 })
                                : formatBytes(row.bytes ?? 0),
                          ),
                        ),
                        iconAction({
                          glyph: rowIcon('delete'),
                          label: t('Remove'),
                          plain: true,
                          danger: true,
                          align: 'end',
                          disabled: busy !== null,
                          onClick: () => removePath(row.key),
                        }),
                      ),
                    ),
                  ),
              (status?.knownData ?? []).filter((row) => !(status?.config?.dataPaths ?? []).includes(row.path)).length > 0
                ? h(
                    'details',
                    { className: 'dsh-sync__details' },
                    h('summary', null, t('Recommended list')),
                    h(
                      'ul',
                      { className: 'dsh-sync__list', style: { marginTop: 8 } },
                      (status?.knownData ?? [])
                        .filter((row) => !(status?.config?.dataPaths ?? []).includes(row.path))
                        .map((row) =>
                          h(
                            'li',
                            { className: 'dsh-sync__item', key: row.path },
                            h(
                              'span',
                              { className: 'dsh-sync__path' },
                              `${t(KNOWN_LABEL[row.id] ?? row.path)} · ${row.path}${row.exists === false ? '' : ` · ${formatBytes(row.bytes ?? 0)}`}`,
                            ),
                            iconAction({
                              glyph: rowIcon('join'),
                              label: t('Add'),
                              plain: true,
                              align: 'end',
                              disabled: busy !== null,
                              onClick: () => { void choosePath(row.path) },
                            }),
                          ),
                        ),
                    ),
                  )
                : null,
            ),
            diffOpen
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog dsh-sync__dialog--wide' },
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('strong', null, diffOpen.title),
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--secondary',
                          type: 'button',
                          onClick: () => setDiffOpen(null),
                        },
                        t('Close'),
                      ),
                    ),
                    diffOpen.subtitle ? h('p', { className: 'dsh-sync__hint' }, diffOpen.subtitle) : null,
                    diffOpen.loading
                      ? h('p', { className: 'dsh-sync__hint' }, t('Loading…'))
                      : diffOpen.error
                        ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, diffOpen.error)
                        : diffOpen.kind === 'pending'
                          ? renderChangeSet(diffOpen, diffOpen.empty)
                          : h(
                              'div',
                              { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                              diffOpen.files.length === 0
                                ? h('p', { className: 'dsh-sync__hint' }, diffOpen.empty)
                                : h(
                                    'ul',
                                    { className: 'dsh-sync__list' },
                                    diffOpen.files.map((file) =>
                                      h(
                                        'li',
                                        { className: 'dsh-sync__item', key: file.path },
                                        h('span', { className: 'dsh-sync__path', style: { overflowWrap: 'anywhere' } }, file.path),
                                        h(
                                          'div',
                                          { className: 'dsh-sync__row' },
                                          file.binary
                                            ? h('span', { className: 'dsh-sync__hint' }, t('Binary file'))
                                            : h(
                                                'span',
                                                { className: 'dsh-sync__hint' },
                                                '+' + String(file.additions ?? 0) + ' −' + String(file.deletions ?? 0),
                                              ),
                                          h('span', { className: 'dsh-sync__chip' }, diffStatusLabel(file.status)),
                                        ),
                                      ),
                                    ),
                                  ),
                              diffOpen.files.length > 0
                                ? h('p', { className: 'dsh-sync__hint' }, format(diffOpen.counted, { count: diffOpen.files.length }))
                                : null,
                              diffOpen.truncated
                                ? h(
                                    'p',
                                    { className: 'dsh-sync__hint dsh-sync__warn' },
                                    String(diffOpen.patch ?? '').length === 0
                                      ? t('This change is too large to show as a diff; the files are listed above.')
                                      : t('The diff is cut off; only the first part is shown.'),
                                  )
                                : null,
                              String(diffOpen.patch ?? '').length > 0
                                ? h('pre', { className: 'dsh-sync__diff' }, patchLines(String(diffOpen.patch)))
                                : null,
                            ),
                  ),
                )
              : null,
            restoreCandidate
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, t('Restore this version?')),
                    h(
                      'p',
                      { className: 'dsh-sync__hint' },
                      format(t('Version {hash} from {at}'), {
                        hash: restoreCandidate.version?.short ?? restoreCandidate.version?.hash ?? '',
                        at: formatTime(restoreCandidate.version?.at),
                      }),
                    ),
                    restoreCandidate.compatibility?.status === 'conflict'
                      ? h(
                          'div',
                          { className: 'dsh-sync__confirm' },
                          h(
                            'p',
                            { className: 'dsh-sync__hint dsh-sync__error' },
                            format(t('This version has plugin conflicts with this DSH ({version}).'), {
                              version: restoreCandidate.compatibility.runtimeVersion ?? '',
                            }),
                          ),
                          compatibilityDetails(restoreCandidate.compatibility),
                          h(
                            'label',
                            { className: 'dsh-sync__switch' },
                            h('input', {
                              type: 'checkbox',
                              checked: restoreAck,
                              onChange: (event) => setRestoreAck(event.target.checked),
                            }),
                            t('Restore anyway, accepting the risk'),
                          ),
                        )
                      : restoreCandidate.compatibility?.status === 'unknown'
                        ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('This version cannot be verified on this device.'))
                        : null,
                    restoreCandidate.pending.length === 0
                      ? h('p', { className: 'dsh-sync__hint' }, restoreCandidate.source === 'archive' ? t('This device\'s configuration already has the same content as this archive.') : t('This device already matches that version.'))
                      : h(
                          'div',
                          null,
                          // The preview carries the difference, collapsed: opening it
                          // lists the files, and opening a file shows its patch. The two
                          // sentences below stay as the fallback for a preview without one.
                          restoreCandidate.changes
                            ? renderChangeSet(restoreCandidate.changes, t(restoreCandidate.source === 'archive' ? 'This device\'s configuration already has the same content as this archive.' : 'This device already matches that version.'))
                            : h(
                                'div',
                                null,
                                restoreCandidate.willWrite.length > 0
                                  ? h(
                                      'p',
                                      { className: 'dsh-sync__hint' },
                                      format(t('The restore will write: {files}'), { files: restoreCandidate.willWrite.join(', ') }),
                                    )
                                  : null,
                                restoreCandidate.willDelete.length > 0
                                  ? h(
                                      'p',
                                      { className: 'dsh-sync__hint' },
                                      format(t('The restore will delete: {files}'), { files: restoreCandidate.willDelete.join(', ') }),
                                    )
                                  : null,
                              ),
                          restoreCandidate.drift.length > 0
                            ? h(
                                'p',
                                { className: 'dsh-sync__hint dsh-sync__warn' },
                                format(t('The restore would replace unsynced edits to: {files}'), {
                                  files: restoreCandidate.drift.map((row) => row.file).join(', '),
                                }),
                              )
                            : null,
                          h(
                            'p',
                            { className: 'dsh-sync__hint' },
                            t('The current configuration is backed up before anything is written.'),
                          ),
                        ),
                    restoreCandidate.notes?.length
                      ? h(
                          'details',
                          { className: 'dsh-sync__details' },
                          h('summary', null, t('Notes')),
                          h('pre', null, restoreCandidate.notes.join('\n')),
                        )
                      : null,
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--primary',
                          type: 'button',
                          disabled: busy !== null
                            || restoreCandidate.pending.length === 0
                            || (restoreCandidate.compatibility?.status === 'conflict' && !restoreAck),
                          onClick: restoreVersion,
                        },
                        busy === 'restore'
                          ? t('Restoring…')
                          : restoreCandidate.compatibility?.status === 'conflict' && restoreAck
                            ? t('Force restore')
                            : t('Restore'),
                      ),
                      restoreCandidate.compatibility?.status === 'conflict' && restoreCandidate.pending.length > 0
                        ? h(
                            'button',
                            {
                              className: 'dsh-sync__button dsh-sync__button--secondary',
                              type: 'button',
                              disabled: busy !== null,
                              onClick: () => void reviewRestoreRepair(),
                            },
                            t('Restore with repairs…'),
                          )
                        : null,
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--secondary',
                          type: 'button',
                          disabled: busy !== null,
                          onClick: () => setRestoreCandidate(null),
                        },
                        t('Close'),
                      ),
                    ),
                  ),
                )
              : null,
            repairOpen
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog', role: 'dialog', 'aria-label': t('Repair plugin compatibility') },
                    h('strong', null, t('Repair plugin compatibility')),
                    h(
                      'p',
                      { className: 'dsh-sync__hint dsh-sync__error' },
                      format(t('This repository configuration has plugin conflicts with this DSH ({version}).'), {
                        version: repairOpen.compatibility?.runtimeVersion ?? '',
                      }),
                    ),
                    compatibilityDetails(repairOpen.compatibility),
                    repairOpen.stale
                      ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('The repair options changed since they were shown. Review them again.'))
                      : null,
                    repairOpen.repair?.runtime?.version
                      ? h(
                          'div',
                          { className: 'dsh-sync__confirm' },
                          h(
                            'div',
                            null,
                            h('strong', null, t('Switch DSH to a compatible version')),
                            h('span', { className: 'dsh-sync__chip dsh-sync__chip--ok', style: { marginLeft: 8 } }, t('Recommended')),
                          ),
                          h(
                            'div',
                            { className: 'dsh-sync__hint' },
                            format(t('DSH {version} accepts every plugin in this configuration. Switch DSH yourself; this page changes nothing until you do.'), {
                              version: repairOpen.repair.runtime.version,
                            }),
                          ),
                          repairOpen.repair.runtime.kind === 'desktop'
                            ? h(
                                'div',
                                { className: 'dsh-sync__hint' },
                                format(t('Use the updater of the DSH desktop app to install version {version}, then download again.'), {
                                  version: repairOpen.repair.runtime.version,
                                }),
                              )
                            : repairOpen.repair.runtime.command
                              ? h(
                                  'div',
                                  null,
                                  h('div', { className: 'dsh-sync__hint' }, t('Run this command to switch, then download again:')),
                                  h('pre', { className: 'dsh-sync__details' }, String(repairOpen.repair.runtime.command)),
                                  h(
                                    'button',
                                    {
                                      className: 'dsh-sync__button dsh-sync__button--secondary',
                                      type: 'button',
                                      onClick: () => void copyRuntimeCommand(String(repairOpen.repair.runtime.command)),
                                    },
                                    repairOpen.copied ? t('Copied.') : t('Copy command'),
                                  ),
                                )
                              : null,
                          h(
                            'div',
                            { className: 'dsh-sync__row' },
                            h(
                              'button',
                              {
                                className: 'dsh-sync__button dsh-sync__button--primary',
                                type: 'button',
                                disabled: busy !== null,
                                onClick: () => setRepairOpen(null),
                              },
                              t('Switch DSH myself'),
                            ),
                          ),
                        )
                      : null,
                    (repairOpen.repair?.packages ?? []).length > 0
                      ? h(
                          'div',
                          { className: 'dsh-sync__confirm' },
                          h('strong', null, repairOpen.repair?.runtime?.version ? t('Or change the plugins on this device') : t('Change the plugins on this device')),
                          h('div', { className: 'dsh-sync__hint' }, t('These changes only edit the copy applied to this device; the repository snapshot stays as it is.')),
                          ...(repairOpen.repair.packages ?? []).map((entry) =>
                            h(
                              'label',
                              { key: entry.name, className: 'dsh-sync__field' },
                              h('span', { className: 'dsh-sync__label' }, `${entry.name}@${entry.version ?? ''}`),
                              (entry.choices ?? []).length === 0
                                ? h('span', { className: 'dsh-sync__hint dsh-sync__warn' }, t('No compatible version was found for this plugin.'))
                                : h(
                                    'select',
                                    {
                                      className: 'dsh-sync__select',
                                      value: repairOpen.selections[entry.name] ?? '',
                                      disabled: busy !== null,
                                      onChange: (event) => {
                                        const value = event.target.value
                                        setRepairOpen((current) => current && ({
                                          ...current,
                                          selections: { ...current.selections, [entry.name]: value },
                                          riskAccepted: false,
                                        }))
                                      },
                                    },
                                    h('option', { value: '', disabled: true }, t('Choose an action')),
                                    ...(entry.choices ?? []).filter((choice) => repairChoiceValue(choice) !== '').map((choice) =>
                                      h(
                                        'option',
                                        { key: repairChoiceValue(choice), value: repairChoiceValue(choice) },
                                        choice.action === 'remove'
                                          ? t('Remove this plugin')
                                          : choice.action === 'exempt'
                                            ? t('Keep it and exempt this DSH version (risky)')
                                            : format(t('Replace with {version}'), { version: choice.version ?? '' }),
                                      ),
                                    ),
                                  ),
                            ),
                          ),
                          repairExempts(repairOpen.repair, repairOpen.selections)
                            ? h(
                                'div',
                                { className: 'dsh-sync__hint dsh-sync__error' },
                                h('div', null, t('An exemption makes DSH load a plugin that does not declare support for this version. It can crash DSH or lose data.')),
                                h(
                                  'label',
                                  { className: 'dsh-sync__switch' },
                                  h('input', {
                                    type: 'checkbox',
                                    checked: repairOpen.riskAccepted === true,
                                    disabled: busy !== null,
                                    onChange: (event) => {
                                      const checked = event.target.checked
                                      setRepairOpen((current) => current && ({ ...current, riskAccepted: checked }))
                                    },
                                  }),
                                  t('I accept the risk of the exemption'),
                                ),
                              )
                            : null,
                          repairComplete(repairOpen.repair, repairOpen.selections)
                            ? null
                            : h('div', { className: 'dsh-sync__hint dsh-sync__warn' }, t('Every plugin needs an action before the changes can be applied.')),
                        )
                      : null,
                    !repairExecutable(repairOpen.repair) && !repairOpen.repair?.runtime?.version
                      ? h(
                          'p',
                          { className: 'dsh-sync__hint dsh-sync__warn' },
                          t('No automatic repair is available. Upgrade DSH, or update or remove these plugins on the device that uploaded the configuration. To apply it unchanged, cancel and use the force option, accepting the risk.'),
                        )
                      : null,
                    (repairOpen.drift ?? []).length > 0
                      ? h(
                          'p',
                          { className: 'dsh-sync__hint dsh-sync__warn' },
                          format(t('This device has unsynced edits to: {files}'), { files: repairOpen.drift.map((row) => row.file).join(', ') }),
                        )
                      : null,
                    repairOpen.failure ? renderInstallFailure(repairOpen.failure) : null,
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      repairExecutable(repairOpen.repair)
                        ? h(
                            'button',
                            {
                              className: 'dsh-sync__button dsh-sync__button--primary',
                              type: 'button',
                              disabled: busy !== null
                                || !repairComplete(repairOpen.repair, repairOpen.selections)
                                || (repairExempts(repairOpen.repair, repairOpen.selections) && repairOpen.riskAccepted !== true),
                              onClick: () => void applyRepair(),
                            },
                            busy === 'repair' ? t('Applying…') : t('Apply selected changes'),
                          )
                        : null,
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--secondary',
                          type: 'button',
                          disabled: busy !== null,
                          onClick: () => setRepairOpen(null),
                        },
                        t('Cancel'),
                      ),
                    ),
                  ),
                )
              : null,
            switchCandidate
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, format(t('Switch to {name}?'), { name: switchCandidate.name })),
                    h(
                      'p',
                      { className: 'dsh-sync__hint' },
                      format(t('This device has unsynced edits to: {files}'), {
                        files: (switchCandidate.pending ?? []).map((row) => row.file).join(', '),
                      }),
                    ),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--primary', type: 'button', disabled: busy !== null, onClick: () => confirmSwitch('upload') },
                        t('Upload and switch'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => confirmSwitch('discard') },
                        t('Switch without uploading'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => setSwitchCandidate(null) },
                        t('Cancel'),
                      ),
                    ),
                  ),
                )
              : null,
            backendCandidate !== null
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, t('Switch the sync backend?')),
                    h(
                      'p',
                      { className: 'dsh-sync__hint' },
                      t('Switching does not upload anything. Changes that are still pending stay on this device until you upload them.'),
                    ),
                    h(
                      'p',
                      { className: 'dsh-sync__hint' },
                      t('Snapshots the other backend already stored on this device are left where they are.'),
                    ),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--primary', type: 'button', disabled: busy !== null, onClick: confirmBackendSwitch },
                        format(t('Switch to {backend}'), { backend: backendLabel(backendCandidate) }),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: keepBackend },
                        t('Keep the current backend'),
                      ),
                    ),
                  ),
                )
              : null,
            createdEnvironment
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, format(t('Created the environment {name}.'), { name: createdEnvironment.name })),
                    h('p', { className: 'dsh-sync__hint' }, t('Uploads and downloads would then act on it. You can also pick it later in the environment menu above.')),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--primary', type: 'button', disabled: busy !== null, onClick: switchToCreated },
                        t('Switch to it'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: keepCreated },
                        t('Stay on the current environment'),
                      ),
                    ),
                  ),
                )
              : null,
            deleteCandidate
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, deleteCandidate.mode === 'remote'
                      ? format(t('Delete the remote environment {name}?'), { name: deleteCandidate.name })
                      : format(t('Remove the environment {name} from this device?'), { name: deleteCandidate.name })),
                    h('p', { className: 'dsh-sync__hint' }, deleteCandidate.mode === 'remote'
                      ? format(t('This environment is not on this device. Deleting it removes the branch {branch} and its snapshots from the remote; no device can join it afterwards.'), { branch: deleteCandidate.branch })
                      : format(t('The remote branch {branch} is kept unless you delete it below. Anyone who can read the repository can still read its snapshots.'), { branch: deleteCandidate.branch })),
                    h(
                      'label',
                      { className: 'dsh-sync__switch' },
                      h('input', {
                        type: 'checkbox',
                        checked: deleteCandidate.deleteRemote === true,
                        onChange: (event) => setDeleteCandidate({ ...deleteCandidate, deleteRemote: event.target.checked }),
                      }),
                      deleteCandidate.mode === 'remote'
                        ? t('Confirm deleting the remote branch')
                        : t('Also delete the remote branch'),
                    ),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--primary',
                          type: 'button',
                          // A remote-only row has nothing local to delete: the
                          // confirmation is the whole decision, so it gates the button.
                          disabled: busy !== null || (deleteCandidate.mode === 'remote' && deleteCandidate.deleteRemote !== true),
                          onClick: removeEnvironment,
                        },
                        t('Remove'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => setDeleteCandidate(null) },
                        t('Cancel'),
                      ),
                    ),
                  ),
                )
              : null,
            createOpen
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    {
                      className: 'dsh-sync__dialog',
                      // Enter submits here the way a short form is expected to; a
                      // focused button keeps its own behaviour.
                      onKeyDown: (event) => {
                        if (event.key !== 'Enter') return
                        if (event.target?.tagName === 'BUTTON') return
                        if (busy !== null || createName.trim() === '') return
                        event.preventDefault()
                        void createEnvironment()
                      },
                    },
                    h('strong', null, t('Create an environment')),
                    h('p', { className: 'dsh-sync__hint' }, t('Each environment owns one branch in the same repository; the first upload creates it.')),
                    h(
                      'label',
                      { className: 'dsh-sync__field' },
                      h('span', { className: 'dsh-sync__label' }, t('Environment name')),
                      h('input', {
                        className: 'dsh-sync__input',
                        value: createName,
                        placeholder: t('For example: Work'),
                        spellCheck: false,
                        autoFocus: true,
                        onChange: (event) => {
                          setCreateName(event.target.value)
                          setCreateError(null)
                        },
                      }),
                    ),
                    h(
                      'label',
                      { className: 'dsh-sync__field' },
                      h('span', { className: 'dsh-sync__label' }, t('Branch (optional)')),
                      h('input', {
                        className: 'dsh-sync__input',
                        value: createBranch,
                        spellCheck: false,
                        onChange: (event) => {
                          setCreateBranch(event.target.value)
                          setCreateError(null)
                        },
                      }),
                      h('span', { className: 'dsh-sync__hint' }, t('Leave empty to derive one from the name under env/.')),
                    ),
                    // A refusal stays next to the fields it is about, so the form
                    // is corrected instead of retyped.
                    createError ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, createError) : null,
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--primary',
                          type: 'button',
                          disabled: busy !== null || createName.trim() === '',
                          onClick: createEnvironment,
                        },
                        busy === 'env' ? t('Creating…') : t('Create'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: closeCreate },
                        t('Cancel'),
                      ),
                    ),
                  ),
                )
              : null,
            feedback
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog dsh-sync__dialog--wide' },
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('strong', null, t('Report a problem…')),
                      h('button', { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: closeFeedback }, t('Close')),
                    ),
                    h('p', { className: 'dsh-sync__hint' }, t('Open an issue for this plugin on GitHub, with a few technical details filled in for you.')),
                    h(
                      'label',
                      { className: 'dsh-sync__field' },
                      h('span', { className: 'dsh-sync__label' }, t('Report type')),
                      h(
                        'select',
                        {
                          className: 'dsh-sync__select',
                          value: feedback.reportType,
                          onChange: (event) => {
                            const reportType = event.target.value
                            // Steps/expected/logs only apply to a bug report; switching away
                            // from Bug clears them so a later switch back starts empty rather
                            // than silently resurrecting text the reader can no longer see.
                            updateFeedback(isBugReport(reportType) ? { reportType } : { reportType, steps: '', expected: '', logs: '' })
                          },
                        },
                        REPORT_TYPES.map((value) => h('option', { key: value, value }, reportTypeLabel(value))),
                      ),
                    ),
                    h(
                      'label',
                      { className: 'dsh-sync__field' },
                      h('span', { className: 'dsh-sync__label' }, summaryLabel(feedback.reportType)),
                      h('textarea', {
                        className: 'dsh-sync__textarea',
                        rows: 4,
                        placeholder: summaryPlaceholder(feedback.reportType),
                        value: feedback.summary,
                        onChange: (event) => updateFeedback({ summary: event.target.value }),
                      }),
                    ),
                    isBugReport(feedback.reportType)
                      ? h(
                          'label',
                          { className: 'dsh-sync__field' },
                          h('span', { className: 'dsh-sync__label' }, t('Steps to reproduce')),
                          h('textarea', {
                            className: 'dsh-sync__textarea',
                            rows: 3,
                            value: feedback.steps,
                            onChange: (event) => updateFeedback({ steps: event.target.value }),
                          }),
                        )
                      : null,
                    isBugReport(feedback.reportType)
                      ? h(
                          'label',
                          { className: 'dsh-sync__field' },
                          h('span', { className: 'dsh-sync__label' }, t('Expected behavior')),
                          h('textarea', {
                            className: 'dsh-sync__textarea',
                            rows: 2,
                            value: feedback.expected,
                            onChange: (event) => updateFeedback({ expected: event.target.value }),
                          }),
                        )
                      : null,
                    isBugReport(feedback.reportType)
                      ? h(
                          'label',
                          { className: 'dsh-sync__field' },
                          h('span', { className: 'dsh-sync__label' }, t('Relevant log output')),
                          h('textarea', {
                            className: 'dsh-sync__textarea',
                            rows: 3,
                            value: feedback.logs,
                            onChange: (event) => updateFeedback({ logs: event.target.value }),
                          }),
                        )
                      : null,
                    h(
                      'details',
                      { className: 'dsh-sync__details' },
                      h('summary', null, t('Automatically collected environment information')),
                      h('p', { className: 'dsh-sync__hint' }, t('Collected automatically from this device; you can review it and edit it before sending.')),
                      feedbackDiagnostics?.error
                        ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('Could not collect environment information.'))
                        : null,
                      h('textarea', {
                        className: 'dsh-sync__textarea',
                        rows: 6,
                        readOnly: !envEditable,
                        'aria-readonly': !envEditable,
                        value: feedback.environment,
                        onChange: (event) => {
                          updateFeedback({ environment: event.target.value })
                          setEnvDirty(true)
                        },
                      }),
                      h(
                        'div',
                        { className: 'dsh-sync__row' },
                        h(
                          'button',
                          {
                            className: 'dsh-sync__button dsh-sync__button--secondary',
                            type: 'button',
                            onClick: () => setEnvEditable((value) => !value),
                          },
                          envEditable ? t('Lock') : t('Edit'),
                        ),
                        h(
                          'button',
                          {
                            className: 'dsh-sync__button dsh-sync__button--secondary',
                            type: 'button',
                            disabled: !envDirty,
                            onClick: restoreEnvironment,
                          },
                          t('Restore collected values'),
                        ),
                        h(
                          'label',
                          { className: 'dsh-sync__switch' },
                          h('input', {
                            type: 'checkbox',
                            checked: feedback.attachEnvironment,
                            onChange: (event) => updateFeedback({ attachEnvironment: event.target.checked }),
                          }),
                          t('Include environment information'),
                        ),
                      ),
                      !feedback.attachEnvironment
                        ? h('p', { className: 'dsh-sync__hint dsh-sync__warn' }, t('The environment section on GitHub will be left blank.'))
                        : null,
                    ),
                    h(
                      'label',
                      { className: 'dsh-sync__switch' },
                      h('input', {
                        type: 'checkbox',
                        checked: feedback.confirmed === true,
                        onChange: (event) => updateFeedback({ confirmed: event.target.checked }),
                      }),
                      t('I checked this report for credentials or other private information before submitting.'),
                    ),
                    feedbackError ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, feedbackError) : null,
                    feedbackFindings?.length
                      ? h(
                          'pre',
                          { className: 'dsh-sync__hint dsh-sync__error' },
                          feedbackFindings.map((finding) => `${finding.path}:${finding.line} ${finding.kind} ${finding.preview}`).join('\n'),
                        )
                      : null,
                    feedbackNotice
                      ? h(
                          'p',
                          { className: `dsh-sync__hint dsh-sync__${feedbackNotice.tone === 'ok' ? 'ok' : 'warn'}` },
                          feedbackNotice.message,
                          feedbackNotice.url ? h('div', null, h('a', { href: feedbackNotice.url, target: '_blank', rel: 'noopener noreferrer' }, feedbackNotice.url)) : null,
                        )
                      : null,
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        {
                          className: 'dsh-sync__button dsh-sync__button--primary',
                          type: 'button',
                          disabled: feedbackBusy,
                          onClick: submitFeedback,
                        },
                        t('Open on GitHub'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: copyFeedback },
                        t('Copy report'),
                      ),
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: closeFeedback },
                        t('Cancel'),
                      ),
                    ),
                  ),
                )
              : null,
            picker
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('strong', null, t('Choose a file or folder')),
                      h('button', { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: () => setPicker(null) }, t('Close')),
                    ),
                    h(
                      'div',
                      { className: 'dsh-sync__crumbs' },
                      (picker.crumbs ?? []).map((crumb) =>
                        h(
                          'button',
                          {
                            className: 'dsh-sync__crumb',
                            type: 'button',
                            key: crumb.path || 'home',
                            onClick: () => { void loadListing(crumb.path) },
                          },
                          crumb.path === '' ? t('Home') : crumb.path.split('/').pop(),
                        ),
                      ),
                    ),
                    picker.error ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, picker.error) : null,
                    h(
                      'ul',
                      { className: 'dsh-sync__list' },
                      (picker.entries ?? []).map((entry) =>
                        h(
                          'li',
                          { key: entry.path },
                          h(
                            'button',
                            {
                              className: 'dsh-sync__entry',
                              type: 'button',
                              onClick: () => {
                                if (entry.kind === 'directory') void loadListing(entry.path)
                                else void choosePath(entry.path)
                              },
                            },
                            h('span', null, entry.kind === 'directory' ? `${entry.name}/` : entry.name),
                            h('span', { className: 'dsh-sync__hint' }, entry.kind === 'directory' ? '' : formatBytes(entry.size ?? 0)),
                          ),
                        ),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h(
                        'button',
                        { className: 'dsh-sync__button dsh-sync__button--primary', type: 'button', disabled: picker.loading === true, onClick: () => { void choosePath(picker.path) } },
                        t('Select this folder'),
                      ),
                    ),
                  ),
                )
              : null,
            fsPicker
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog', role: 'dialog', 'aria-label': fsPicker.mode === 'zip' ? t('Choose a zip to load') : t('Choose the archive folder') },
                    h(
                      'div',
                      { className: 'dsh-sync__row dsh-sync__row--between' },
                      h('strong', null, fsPicker.mode === 'zip' ? t('Choose a zip to load') : t('Choose the archive folder')),
                      h('button', { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', onClick: () => setFsPicker(null) }, t('Close')),
                    ),
                    h('p', { className: 'dsh-sync__path' }, fsPicker.path || '…'),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h('button', {
                        className: 'dsh-sync__button dsh-sync__button--secondary',
                        type: 'button',
                        disabled: fsPicker.loading === true || !fsPicker.parent,
                        onClick: () => { void openFsPicker(fsPicker.mode, fsPicker.parent) },
                      }, t('Up one level')),
                      h('button', {
                        className: 'dsh-sync__button dsh-sync__button--secondary',
                        type: 'button',
                        disabled: fsPicker.loading === true,
                        onClick: () => { void openFsPicker(fsPicker.mode, fsPicker.home) },
                      }, t('Home')),
                      fsPicker.mode === 'dir'
                        ? h('button', {
                            className: 'dsh-sync__button dsh-sync__button--secondary',
                            type: 'button',
                            disabled: fsPicker.loading === true,
                            onClick: () => { void openFsPicker('dir', status?.archive?.defaultDir) },
                          }, t('Default folder'))
                        : null,
                      h(
                        'label',
                        { className: 'dsh-sync__switch' },
                        h('input', {
                          type: 'checkbox',
                          checked: fsPicker.showHidden === true,
                          onChange: (event) => setFsPicker({ ...fsPicker, showHidden: event.target.checked }),
                        }),
                        t('Show hidden items'),
                      ),
                    ),
                    fsPicker.error ? h('p', { className: 'dsh-sync__hint dsh-sync__error' }, fsPicker.error) : null,
                    h(
                      'ul',
                      { className: 'dsh-sync__list' },
                      (fsPicker.entries ?? [])
                        .filter((entry) => fsPicker.showHidden === true || !entry.hidden)
                        .map((entry) =>
                          h(
                            'li',
                            { key: entry.path },
                            h(
                              'button',
                              {
                                className: 'dsh-sync__entry',
                                type: 'button',
                                disabled: busy !== null,
                                onClick: () => {
                                  if (entry.kind === 'directory') void openFsPicker(fsPicker.mode, entry.path)
                                  else void loadArchive(entry.path)
                                },
                              },
                              h('span', null, entry.kind === 'directory' ? `${entry.name}/` : entry.name),
                              h('span', { className: 'dsh-sync__hint' }, entry.kind === 'directory' ? '' : formatBytes(entry.size ?? 0)),
                            ),
                          ),
                        ),
                    ),
                    fsPicker.mode === 'dir'
                      ? h(
                          'div',
                          { className: 'dsh-sync__row' },
                          h(
                            'button',
                            {
                              className: 'dsh-sync__button dsh-sync__button--primary',
                              type: 'button',
                              disabled: busy !== null || fsPicker.loading === true || !fsPicker.path,
                              onClick: () => saveArchiveDir(fsPicker.path === status?.archive?.defaultDir ? '' : fsPicker.path),
                            },
                            t('Use this folder'),
                          ),
                        )
                      : h('p', { className: 'dsh-sync__hint' }, t('Pick a .zip exported by this plugin; it is checked, then copied into the archive folder.')),
                  ),
                )
              : null,
            pendingAdd
              ? h(
                  'div',
                  { className: 'dsh-sync__overlay' },
                  h(
                    'div',
                    { className: 'dsh-sync__dialog' },
                    h('strong', null, format(t('Warnings for {path}'), { path: pendingAdd.path })),
                    pendingAdd.warnings.map((warning) => h('p', { className: 'dsh-sync__hint dsh-sync__warn', key: warning }, t(warning))),
                    h('p', { className: 'dsh-sync__hint' }, format(t('{size} in {count} file(s)'), { size: formatBytes(pendingAdd.bytes), count: pendingAdd.files })),
                    h(
                      'div',
                      { className: 'dsh-sync__row' },
                      h('button', { className: 'dsh-sync__button dsh-sync__button--primary', type: 'button', disabled: busy !== null, onClick: () => { void addPath(pendingAdd.path) } }, t('Add anyway')),
                      h('button', { className: 'dsh-sync__button dsh-sync__button--secondary', type: 'button', disabled: busy !== null, onClick: () => setPendingAdd(null) }, t('Cancel')),
                    ),
                  ),
                )
              : null,
          )
        }

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'settings-sync',
              order: 85,
              label: () => t('Settings sync'),
            },
            SyncSection,
          ),
        )
      },
    }
  },
})
