# Installing and updating: the `atomaut` command

The `atomaut` a person types must be the installed tool. On 2026-10-25 it was not: `agent-org` in the shell was an alias in `~/.zshrc` to an old checkout (v0.276.0) while the installed tool was v0.304.1. `atomaut update`, typed by hand, ran that stale code, moved `current` to v0.306.0 without the board's UI build, and the board showed "The UI build is missing". Nothing warned that the command was not the installed tool (A11-285). This page says what the command is, who writes it, and what checks it.

## What the command is

The installed tool is `<atomaut home>/tool/current` (`~/.atomaut/tool/current`, or under `$ATOMAUT_HOME`), a link to the newest folder under `tool/versions/`. An update moves the link; every service runs through it.

The `atomaut` command is a **shim**: a small script that runs `<atomaut home>/tool/current/src/bin.ts`. It names `current` and never a version folder, so an update changes what it runs and the shim is never rewritten.

| Who | Where it writes the shim |
|---|---|
| `install.sh` | `~/.local/bin/atomaut` (`$ATOMAUT_BIN_DIR`), at the end of every install and update. |
| `atomaut onboard` | `binDir` (the host file's, else `~/.local/bin`), when there is none, on a host that declares no project. |
| `atomaut host:install` | `binDir`, on an org host (one that declares a `primary` project): the shipped `host/atomaut`, rendered to run `current` when the machine has one, else host.json's `tool`. A host file with no `tool` is given none, and only a launcher known to run another copy is brought onto `current`. |

`install.sh` and `onboard` write the same bytes: a test holds `install.sh`'s text and `src/install/shell-command/launcher.ts` to each other. An org host's launcher is `host/atomaut`, which runs the same `current` in different words.

On an org host, `atomaut update` runs `host:install --unattended` after it, so a launcher that differs from the one the release ships is rewritten, and the copy it replaced is kept beside it as `agent-org.bak-<stamp>`. When that launcher is known to have run something other than `current` (a checkout, say), the update also says `pointed <binDir>/agent-org at <atomaut home>/tool/current`. A launcher already equal to the shipped one is not written. This needs a systemd user manager, which an org host has.

## The `node` the units start

Every shipped unit that runs the tool's own code starts `%h/.local/bin/node`, and the shipped scripts call a bare `node` on a `PATH` that leads with `binDir`. So the host install on an org host, run by a person or by an update, links the node it runs under at both places when there is none (HEY-35). A node that is already there is left alone, and a link whose target is gone is made again. Something there that cannot be run is not replaced: the install says so and fails, after installing the rest. `host:check` reports `NODE MISSING` for a node a unit starts that cannot be run, and names the units. It also reports `UNIT FAILED` for a shipped service whose last run failed, which an active timer does not show.

## What doctor checks

`atomaut doctor` has an `atomaut command` row, straight after `launcher`. It asks the person's login shell what `atomaut` is (`$SHELL -lic 'type atomaut'`: an alias, a function or a file on `PATH`), follows it to the copy of the tool it runs, and compares that with the installed tool.

- **ok**: it reaches the installed tool through `current`: the shim, or an alias or function naming `~/.atomaut/tool/current/src/bin.ts`.
- **ok (development)**: it runs the checkout host.json names as `devTool` (an absolute path), and that checkout is at least as new as the installed tool.
- **fail**: it runs anything else. The row says what it is (an alias, a function or a file), where it is defined (`~/.zshrc:42`), which copy it runs and that copy's version against the installed one, and the exact fix. A path that names a version folder directly (`tool/versions/v0.306.0`) fails even while `current` names that folder, because the next update leaves it behind.
- **ok** (nothing to compare): this machine has no installed tool yet (no `current`), as on an install that has not migrated. There is nothing for the command to be compared with.
- **warn** (passes): the shell could not be asked (it timed out, or answered with nothing the check understands), or it finds no `atomaut` on `PATH`. The row says how to look: `type atomaut`.

To read a fail, take the file and line it names, and run the fix it prints:

```
node ~/.atomaut/tool/current/src/bin.ts command:check --fix
```

It is run through `current` on purpose: the `atomaut` you type may be the thing that is wrong.

### How a copy's age is told

Two release folders are ordered by their tags. Anything else, a checkout of `main` for one, is ordered by git: the installed release's source commit (the first parent of its tag commit in the mirror `tool/repo.git`) must be in the copy's history. `main`'s `package.json` says `0.2.0` and lags every tag, so a version number cannot place a checkout. A copy that does not hold the commit cannot be told, and it counts as older; the fix is `git -C <copy> fetch origin --tags`.

### Developing from a checkout

Name the checkout in the host file, as an absolute path:

```json
{ "devTool": "/home/me/src/agent-org" }
```

Doctor then passes an `atomaut` that runs that checkout while it is at least as new as the installed tool, and fails it as soon as it is older.

### The `host file tool` row

The `gh` wrapper mints App tokens with the copy host.json's `tool` names, while every unit and the launcher run `~/.atomaut/tool/current`. Moving the link does not change `tool`, so on a host with an installed version the row fails when `tool` is anything else, a version folder included, and names both versions.

```
atomaut tool:check --fix
```

It sets `tool` to the link, keeping the old host file beside it, and rewrites the installed `gh` wrapper, keeping a copy of the old one. It changes nothing else: it installs no unit and enables no timer, and it creates no wrapper where there is none. Without `--fix` it prints the row and exits 1 when it fails. An update also moves `tool` to the link, as migration 3 of the host file ([ADR 0032](adr/0032-the-host-file-only-gains-settings.md)). `doctor --fix` and the update run the command for a row that still fails.

### When the `gh` wrapper is written

The wrapper is rendered from the host file `ATOMAUT_HOST` names, and its token minter and authoring switch run from that file's `tool`. It is written only when `tool`, with links resolved, is the tool the writing process runs from, so `~/.atomaut/tool/current` and the release behind it are one tool. A host file that names no `tool` is judged by the primary project's `packages/agent-org`, which is what its wrapper would run. Otherwise the wrapper is not written, and the refusal names the host file and both folders. `host:install` run by a person asks this before it writes anything: it stops with an error, having installed nothing, and gives the command that runs the named tool's install and how to repair `tool` (only the repair where that folder is not there). The unattended one goes on to the launcher and the rest. This holds for every writer: the tick, the instance's start-up, `host:install` and `tool:check --fix`.

`atomaut host:check --json` is not read-only: it rewrites the installed wrapper when its App identity or programs are not what the host file declares, under the rule above. When the rule refuses, it says so on stderr and leaves the file as it is.

## The check at the end of every install

`install.sh` and `onboard` end by running the same check: `atomaut command:check --fix --ask`, from the release just installed. If the shell's `atomaut` is an alias, a function or a file on `PATH` that is not the installed tool, they say so, show the file and line, and offer to fix it:

- An **alias** or a **one-line function** is commented out under the marker `# atomaut (A11-285): replaced by the installed command <binDir>/atomaut on <date>; was:`. A **multi-line function** is commented out up to the first line that is `}` alone.
- A **file on `PATH`** is renamed to `<file>.before-atomaut-<stamp>`, and the shim is written in its place.
- Before either, the whole start-up file is kept as `<file>.before-atomaut-<stamp>`, byte for byte. Nothing is deleted.
- Only a definition that stands alone is edited: an alias alone on its line, or a function whose closing `}` it can find. An alias that shares its line with another command, or runs past it, is left as it is, and the fix says so. After an edit the person's shell is asked to accept the file (`<shell> -n`); a file it refuses (the definition was the only statement of an `if`, say) is put back exactly as it was, and its backup removed.
- A start-up file that is a link is edited where it lives, when that is inside the home folder. A file outside the home folder (`/usr/local/bin/atomaut`, a system `zshenv`, a link into one) is never edited; the fix names the command for the person to run.
- On an org host (the host file declares a `primary` project), the launcher in `binDir` belongs to `atomaut host:install`: `onboard` writes none, `command:check --fix` does not rewrite it, and a stale one fails the row with `host:install` as the fix. An alias or function is fixed there as anywhere.

At a terminal, `install.sh` asks `Replace it with the installed command? A backup is kept. [Y/n]` on `/dev/tty` (it cannot ask on stdin when run as `curl ... | bash`), and onboard asks through its own prompt. With nobody to ask, both replace without asking, and say so.

**The install does not report success while the shell's `atomaut` would run another copy.** If the fix is declined, or cannot be made, `install.sh` ends with its failure line, and onboard ends with `atomaut is not fully set up` and a ✗ line, in both cases with the fix to run. A release older than this change has no check, and `install.sh --version` of one skips it.

`atomaut update` does not edit start-up files: it also runs from the auto-update timer, where nobody is there to see a start-up file change. It refuses from an older copy instead (below), and doctor reports the row.

## Commands that refuse to run from the wrong copy

`update`, `host:install` and `start` change the install or the services, so they refuse to run from a copy of the tool that is not the installed one and is older than it (or whose age cannot be told). Exit status 2, and the message says which copy ran and how to run the right one:

```
atomaut update: refused: this ran ~/old/agent-org (v0.276.0), which is not the installed tool and is older than it (v0.304.1). Run `~/.local/bin/atomaut update`, or `node ~/.atomaut/tool/current/src/bin.ts update`; `atomaut doctor` shows what your `atomaut` runs. `--allow-older-copy` runs it from this copy anyway.
```

`--allow-older-copy`, anywhere in the arguments, runs the command from that copy anyway, for development. The bin removes it, so the command never sees it. The installed tool, a newer copy, and a machine with no `current` yet (an install that has not migrated) run as they always did. Every other command starts without any comparison.

A copy older than this change has no guard; the doctor row and the end-of-install check cover that case.

## Reading the herdr plugin row

`atomaut doctor` has a `herdr plugin <owner/repo>` row for each herdr plugin atomaut installs and herdr lists, when `herdr` is on `PATH`: whether it is at the newest release the last `atomaut update` saw. Read a host's row from the installed tool's doctor:

```
node ~/.atomaut/tool/current/src/bin.ts doctor
```

The `atomaut` on `PATH` can run an older checkout, and a checkout from before these rows prints none. On the agents host it ran `/home/agent/repos/agent-org` at v0.277.0, which predates them (A11-184), so its doctor had no herdr rows at all. A missing row there says nothing about the plugin. The update that carries A11-310 points an org host's launcher at `current`; until a host has had it, and whenever doctor's `atomaut command` row fails, read the herdr rows through `current`.

The Mac of A11-287's check, which no run can reach, has a stand-in. `atomaut herdr-upkeep:rows <dir>` reads no Mac: it always replays what was recorded of that one (the web UI installed with no `--ref` at commit `57d1f327`, with v0.4.18 the newest release). On any host, and without changing it, it writes the row before upkeep (`herdr-plugin-row-before.txt`) and after it (`herdr-plugin-row-after.txt`), and what upkeep did (`herdr-upkeep-run.txt`). It exits 0 when the row warns before, upkeep reports no failure and the row is ok at the newest release after. A stand-in shows wording and order only.
