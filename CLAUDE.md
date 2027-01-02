# Repository instructions

## Scope

These rules apply to the two VS Code extensions and to `scripts/`:

- `Budget_App/vscode-extension` (Budget App)
- `Portfolio_Reader/vscode-extension` (Portfolio Reader)

The other projects of this repository have no release gate.

## Commands

Run them from the root of the repository.

| Command | Content | Duration |
|---|---|---|
| `npm run check:fast` | validate, script tests, type checks, unit tests | about 6 s |
| `npm run check` | all of the above, smoke tests, both VSIX files, tests in a real VS Code | about 80 s |
| `npm run release -- <app>[=patch\|minor\|major] --notes <app>=<file>` | `check`, commit, tag, push, GitHub release | |

`<app>` is `budget` or `portfolio`. `check` needs VS Code, `xvfb-run`, `timeout` and `unzip`.
Set `VSCODE_BIN` to the VS Code executable if it is not found. Do not use the shell wrapper `/usr/bin/code`.
`check` does not run inside a command sandbox, because the virtual display cannot start there.

## Rules

| Rule | Check that enforces it |
|---|---|
| Work on a branch. | None. A release refuses every other branch than `main`. |
| Never push an extension change to `main` by hand. | The `pre-push` hook. |
| Never install a VSIX from uncommitted files. Build it with `npm run package`. | `package` refuses uncommitted files. |
| Add a test with each behaviour change. | None. |
| Never commit financial data, also not on a branch. The repository is public. | `validate` and the hook refuse the file types. They do not read the content. |

A new smoke script must be in `checks` of `scripts/apps.mjs`. A new file of a VSIX must be in `files` or `folders`.

## Versions

- Budget App: the newest CHANGELOG section is the **last** one. Tags are `vscode-extension-vX.Y.Z`.
- Portfolio Reader: the newest CHANGELOG section is the **first** one. Tags are `portfolio-reader-vX.Y.Z`.

Do not change a version or add a CHANGELOG section for a normal release. The release does both from the notes file.
The notes file has `- ` lines and their indented continuations only. Keep it outside the repository.

## Release

Run it in the checkout that has `main`.

1. Merge the branch into `main`.
2. Run the dry run: `npm run release -- <app> --notes <app>=<file> --dry-run`. Write the `--` before the arguments.
3. Read the warnings. If there is a warning, ask the user.
4. Run the release: the same command without `--dry-run`.
5. Look at the workflow `Web apps (GitHub Pages)`.

## Recovery

After an interrupted or failed release, run the same command again without levels and notes.
If one extension of the command is already complete, remove its name.

## Hook and CI

- The user activates the hook with `npm run hooks:install`. It applies to all worktrees that contain `scripts/git-hooks`.
- A merge on the GitHub page does not use the hook.
- The workflow `Checks` detects mistakes after a push. It does not stop the Pages workflow.
