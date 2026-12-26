# Install

[Back to the README](../../README.md). [docs/installing-and-updating.md](../installing-and-updating.md) is the longer account of installing and updating.

Install the newest release with one command. It uses no `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/hey-proxie/atomaut/main/install.sh | bash
```

**Prerequisites:**

- git;
- tar and gzip;
- curl, which downloads the board UI's build from the release (see below);
- Node 24 or newer;
- one way to run pnpm 10.34.5: the corepack beside `node`, a `corepack` on `PATH`, or else `npm exec`, which every npm has. You never need a global pnpm;
- herdr 0.9.3, which runs every worker's terminal. You do not install it yourself: `atomaut onboard` installs the version each release pins when it is missing (by hand: herdr's install page, https://herdr.dev/docs/install/, or the command `atomaut doctor` prints). The installer only says so when herdr is missing, and still installs atomaut.

The installer checks all of these before it changes anything, and lists every one that is missing with the command that fixes it for your platform (Homebrew, nvm, fnm, or a download from nodejs.org). It prints a header, one line per step, then whether atomaut is installed and the next commands. When its output is not a terminal, the last line is `atomaut install OK: ...` or `atomaut install FAILED: ...`, and a failure says what was changed (usually nothing). `--verbose` also shows where it keeps the mirror, the version folders and the `current` link.

**Homebrew note:** Homebrew's `node` formula, like every Node from 25 on, ships no corepack. The installer then runs pnpm through `npm exec`, and says so on the dependencies line. `brew install corepack` (or `npm install -g corepack`) adds corepack if you want it. Reinstalling Node is not a fix for this.

The installer keeps a bare mirror of the repository in `~/.atomaut/tool/repo.git` (`$ATOMAUT_HOME/tool` when that is set), builds the newest release tag
into a folder of its own, `tool/versions/<tag>`, with the release's dependencies, points `tool/current` at it, and writes the `atomaut` launcher into
`~/.local/bin`, which runs through `current`. It changes nothing else. When `~/.local/bin` is not on your `PATH`, it prints the line to add. Add
`-s -- --version vX.Y.Z` after `bash` to install one release. Running it again builds the newest release beside the others and moves `current`. An earlier
install's checkout, `~/.atomaut/agent-org`, is left as it is, and `atomaut update` moves its services onto `current`.

**A release that ships the board UI's build** (its `package.json` says `"agentOrg": { "shipsUiBuild": true }`, as every release from A11-191 on does) is given it as one more step, `Downloaded its UI build`: the installer downloads `atomaut-ui-<tag>.tar.gz` and its `.sha256` from the release on GitHub (or from `$ATOMAUT_RELEASES_URL` when that is set, which is where the tests point it), checks the one against the other, and unpacks it into `tool/versions/<tag>/ui-build/` before `current` moves. A checksum that does not match, or a release whose build CI has not attached yet (it is attached a few minutes after the tag), fails the install and leaves `current` where it was; the message says which, and running it again later is the fix. A release before the marker installs as it always did, with no download. `--verbose` adds the address and the verified checksum. `atomaut update` follows the same rule: it fetches and verifies the build before it moves `current`, refuses the move (and tries again on its next run) when it cannot, and, when it finds nothing newer, gives the folder `current` names its build if its release ships one and the folder has none.

## As a project's dependency

`atomaut` is published to no registry. A project takes it as a git dependency pinned to a release tag, with `typescript` beside it:

```bash
pnpm add -D typescript "github:hey-proxie/atomaut#semver:^0.1.0"
pnpm exec atomaut <command> [args]
```

`atomaut` with no command, or a name that is not a command, refuses and lists the commands with what each one does; `atomaut --help` prints the same list. There is no default command. A command is the
name a project's `package.json` script used (`row-file`, `pr:open`, `board:settle`), and `src/commands.ts` is the table.

## What an install holds

`src/` (the programs and their data, without `*.test.*`), `host/` (the unit templates `host:install` reads), `LICENSE`, `README.md`, `docs/guide/` (the pages the README links to) and
`package.json`. The tests are not shipped: they read the project's tree and run in this repository's CI. A version folder installed from a release that ships the board UI's
build also holds `ui-build/` (A11-191): the static files CI built and attached to the release, which `ticket:ui` serves at `/`. It lives inside the version folder, so a run
that started on a version keeps that version's UI, and a prune removes it with the folder.

`typescript` is resolved from the project's directory first and the tool's own tree second, which has its own copy, so the tool parses the project's code
with the project's compiler. Tested on Node 24.21.0.

## The Claude login on an unattended host

Every worker runs `claude`, and `claude` needs a login. A login made with `claude auth login` is interactive: it has a time limit and cannot be renewed past it. On 2026-12-15 the agents host's login ran out. Every new worker opened at `Please run /login` and sat idle until a person read the panes. The board now notices (see "Every run waits on the Claude login" in [troubleshooting.md](troubleshooting.md)), but the fix that does not depend on a person is a token that does not run out with an interactive login. Use one on every host that runs workers unattended. This path is for the Linux agents host; a macOS host's launchd units read no such file.

1. **Make the token**, once, as the user the services run as: `claude setup-token`. It prints a long-lived token for unattended jobs. Claude Code reads it from the `CLAUDE_CODE_OAUTH_TOKEN` environment variable.
2. **Put it where the services read it**, in `~/.config/agent-org/claude.env`, mode 600, without printing it or putting it in your shell history. `read -rs` takes it without echo:

   ```bash
   mkdir -p ~/.config/agent-org
   umask 077
   read -rs -p 'CLAUDE_CODE_OAUTH_TOKEN: ' token && printf '\nCLAUDE_CODE_OAUTH_TOKEN=%s\n' "$token" > ~/.config/agent-org/claude.env
   unset token
   chmod 600 ~/.config/agent-org/claude.env
   ```

   The file is one line, `CLAUDE_CODE_OAUTH_TOKEN=<token>`. Never paste the token into a ticket, a pull request, a log or a chat, and never put it in the host file: the board writes it into none of its files, and `atomaut doctor` reads the file only to see that the line is there.
3. **Rewrite the units**, so the herdr and instance services read the file: `atomaut start herdr` and `atomaut start instance`. Each unit then carries `EnvironmentFile=-%h/.config/agent-org/claude.env`. The `-` makes the file optional, so a host with no token starts as it did, and the token is never an `Environment=` line or an argument, so it is in no unit file and no process listing.
4. **Restart herdr at a quiet moment**, with no live run on the board: `atomaut stop herdr` and then `atomaut start herdr`. Every pane restarts once, because a pane inherits the environment of the herdr server that started it. The instance then reads the same token for its own checks.
5. **Check it**: `atomaut doctor`. The `claude token` row says the file is there, mode 600, the user's, and holds the line (it is a warning, never a failure, until you do this). The `claude login` row says how the login is held (`logged in (<method>), expires <date>`), warns when an interactive login ends within 72 hours, and fails when it has already ended: `run claude auth login on this host`.

An interactive login still works until it ends, so a host a person watches can go on with one. Do not leave a host unattended on one.
