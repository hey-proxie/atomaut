/**
 * Split out of `src/host-units/host-drift-findings-and-notes.ts` so every part stays within 500 lines (max-lines burndown, module 39 declarations).,Moved: ASKS_CODE_HOST, COMPILE_CACHE_ENV, GLOBAL_GITCONFIG, GLOBAL_ZSHENV, HOME_CACHE_DIRECTORY, HUMAN_ACCOUNT_ALLOWED, OwnedIdentityFile, SHADOW_WINDOW_MARKER_NAME, SpawnWalk, WindowEnd, codexTrustDrift, codexTrustIn, declaredCompileCache, declaredConfigDir, defaultGitConfig, defaultSystemctl, endedOnPurpose, failedUnits, humanConfigDir, identityLines, installedOnlyIdentity, lastStopRow, longRunningDrift, parsedOrNull, readZshenv, requiredWrapper, seatWrapperDirectory, seatWrapperFiles, seatWrapperNotes, systemdUserAvailable, toolVersionFindings, unitDrift, unitState, windowEnd, windowRecordPath, wrapperOf, zshResolvesClaude, zshenvCompileCache, zshenvNote. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { localImports } from "../lib/local-import-closure.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { agreementReport } from "../lib/tool-version-agreement.ts";
import { homeHostConfig, stateEntryPath } from "../host-config.ts";
import { activeCodeHost } from "../plugins/active.ts";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import {
  INSTALLED_DIR, environmentDeclarations, execCommands, identityDeclarations, shippedScriptText,
  shippedUnitText, startedByEnable, textOf, type HostConfig, type ShippedDeps, unitPrefix,
} from "./shipped-unit-texts-and-declarations.ts";
import {
  ask, codexTrustedProjects, readToolVersionAgreement,
} from "./host-drift-findings-and-notes-m1.ts";
import type { Finding } from "./host-drift-findings-and-notes-m1.ts";

/**
 * A FILE THAT ASKS THE CODE HOST FOR ITS ROWS SPAWNS `gh` IN EFFECT (A11-160, step 9). No file outside `plugins/github` holds a `gh` spawn any more (`gh-call-ratchet.test.ts`), so the spawn a unit reaches is the code
 * host's: the process the plugin starts for a caller that imports `rows()` runs under the unit's own `GH_CONFIG_DIR`, and a unit that does not declare one gets the person's account all the same.
 */
export const ASKS_CODE_HOST = /\bfrom\s+["'][^"']*plugins\/rows\.ts["']/;

/**
 * UNITS THAT MAY ACT AS THE HUMAN ACCOUNT, each with the reason. EMPTY, and that is the point (chairman,
 * #1950, #2332): the one entry there was, the corpus release, moved to `a11ign-ai-leads` once that account
 * had write on `a11ign/corpus-backups`. An entry needs `ceo`'s ruling, so it is a line in a reviewed file
 * rather than an `Environment=` line nobody reads.
 * @type {Record<string, string>}
 */
export const HUMAN_ACCOUNT_ALLOWED: Record<string, string> = {};

export type SpawnWalk = { read: typeof readFileSync; exists: typeof existsSync; imports: typeof localImports; repoRoot: string; scripts: Record<string, string>; seen: Set<string> };

/**
 * The account a unit DECLARES: the LAST `GH_CONFIG_DIR` its `Environment=` lines leave in force (systemd
 * applies them in order), or `null` when it declares none.
 * @param unitText @returns {string | null}
 */
export function declaredConfigDir(unitText: string): string | null {
  const declared = identityDeclarations(unitText);
  return declared.length === 0 ? null : declared[declared.length - 1].value;
}

/**
 * DOES THE REVIEWER'S CODEX TRUST EVERY CLONE `host.json` DECLARES (#3702)? A keyed reviewer starts in `clones.<key>`, and a Codex that
 * does not trust that directory blocks at startup (`agent_not_ready`), so the pull request behind it has no reviewer and the tick repeats
 * the line. `~/.codex/config.toml` is outside every repository and each entry was added by hand: `toolchain`'s clone was declared by
 * #3578 and sat untrusted for over an hour.
 *
 * READS AND NEVER WRITES, and says so in its remedy: a `trust_level = "trusted"` entry lets Codex load that repository's project
 * configuration for a reviewer running with `approval_policy = "never"`, so it is a grant a ruling makes per repository, not a tool's
 * act (`product-manager`, #3702). A host with no `clones` has nothing to check; an absent or unreadable config is a finding that
 * says which, because absent is not "trusts everything" and unreadable is not "trusts nothing".
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.readCodexConfig the function
 */
export function codexTrustDrift(deps: { host?: HostConfig; readCodexConfig?: (path: string) => string; } = {}): Finding[] {
  const host = deps.host ?? homeHostConfig();
  const { readCodexConfig = (path: string) => readFileSync(path, "utf8") } = deps;
  const clones = Object.entries(host.clones ?? {});
  if (clones.length === 0) return [];
  const config = join(host.home, ".codex", "config.toml");
  const { trusted, unknown } = codexTrustIn(config, readCodexConfig);
  return clones.filter(([, clone]) => !trusted.has(clone)).map(([key, clone]) => ({ unit: clone, problem: "CLONE NOT TRUSTED BY CODEX", manualFix: true,
    detail: `\`clones.${key}\` is declared in host.json and \`${config}\` ${unknown === null ? "has no `trust_level = \"trusted\"` table for it"
      : `could not vouch for it: ${unknown}`}, so a Codex reviewer for \`${key}\` is blocked at startup and its pull request has no reviewer (#3702). `
      + `This check edits nothing: trusting a repository is a ruling per repository. Once ruled, add \`[projects."${clone}"]\` with `
      + "`trust_level = \"trusted\"` for that exact path and nothing wider." }));
}

function codexTrustIn(config: string, readCodexConfig: (path: string) => string): { trusted: Set<string>; unknown: string | null } {
  try {
    return { trusted: codexTrustedProjects(readCodexConfig(config)), unknown: null };
  } catch (cause) {
    const unknown = (cause as NodeJS.ErrnoException).code === "ENOENT" ? "it does not exist" : `it could not be read (${(cause as Error).message})`;
    return { trusted: new Set(), unknown };
  }
}

/**
 * The person's own `gh` config, however a unit spells the home directory -- or an EMPTY value, which
 * declares nothing (`GH_CONFIG_DIR=` reads as unset to the wrapper, so it routes as a shell with no
 * workspace id: the person). The home is the HOST's (`host.json`), never a literal.
 */
export function humanConfigDir(home: string) {
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(?:|(?:${escaped}|%h|\\$HOME|~)/\\.config/gh/?)$`);
}

/**
 * WHERE A UNIT'S NODE PROCESSES KEEP V8'S COMPILE CACHE (#2458). `tsc`, `eslint`, `rstest` and `changeset`
 * each call `module.enableCompileCache()` with no directory, and with `NODE_COMPILE_CACHE` unset Node then
 * writes `<os.tmpdir()>/node-compile-cache`. The entry is keyed by source text AND path, so the same file in
 * two worktrees is two entries: measured 895 files from one `pnpm run lint`, and 141,353 inodes in the
 * 2026-09-25 outage. A unit that runs any of them via `pnpm run` inherits its cache from the unit, never from
 * `~/.zshenv`, which only a login shell reads.
 */
const COMPILE_CACHE_ENV = "NODE_COMPILE_CACHE";

/** A directory under a home's `.cache`: the `%h` specifier, or an absolute `/home/<user>` (a unit cannot expand `~`). */
export const HOME_CACHE_DIRECTORY = /^(?:%h|\/home\/[A-Za-z0-9._-]+)\/\.cache\/[^/\s]+/;

/**
 * The compile-cache directory a unit's `Environment=` lines leave in force, or `null` when it declares none.
 * @param unitText @returns {string | null}
 */
export function declaredCompileCache(unitText: string | null): string | null {
  const declared = environmentDeclarations(unitText, COMPILE_CACHE_ENV);
  return declared.length === 0 ? null : declared[declared.length - 1].value;
}

export type WindowEnd = { cause: string, ticks: number, at: string };

/** The marker `shadow-window.ts --arm` creates, by name; `shadow-reads.ts` owns the constant and this file does not import it (its closure is the candidate's). */
const SHADOW_WINDOW_MARKER_NAME = "shadow-window-open";

/**
 * THE FINDINGS, one line each, or an empty list when the host matches the repository.
 *
 * A HOST THAT CANNOT BE ASKED REPORTS NOTHING, and that is deliberate rather than lax. This runs in CI
 * and in every developer checkout, where `~/.config/systemd/user` does not exist and `systemctl --user`
 * is not a command -- and a check that cried "no timers installed!" on a Mac would be turned off within
 * a day, taking the real finding with it. The signal is a unit that IS shipped on a host that DOES run
 * systemd; everywhere else this is silent by construction.
 *
 * @returns
 */
export function unitDrift(states: ReturnType<typeof unitState>[]): Finding[] {
  return (states ?? []).flatMap((state) => {
    if (!state.present) {
      return [{ unit: state.unit, problem: "NOT INSTALLED",
        detail: `shipped in packages/agent-org/host/ and absent from ${INSTALLED_DIR}. It cannot run.` }];
    }
    if (state.current === false) {
      // #1974: THE ONE STALE THAT MUST NOT BE FIXED BY THE REMEDY. `host:install` copies the repository
      // OVER the host, so when the only thing the host has that the repository lacks is the line saying
      // which account the unit spends, the remedy deletes it -- and the failure it re-creates is the
      // silent one. Reported as its own problem rather than as detail on a STALE, because a reader
      // scanning problem words for "is this urgent" must not read it as the ordinary case.
      if (state.identityRevert?.length) {
        return [{ unit: state.unit, problem: "STALE -- REINSTALLING WOULD REVERT AN IDENTITY",
          revertsIdentity: true,
          detail: `the installed copy carries \`${state.identityRevert.join("`, `")}\` and the repository's `
            + "does not, so `pnpm run host:install` would DELETE that line. The unit would then inherit "
            + "whatever account `gh` falls back to -- on this host a person's -- and spend a human's "
            + "rate limit until it ran out, then refuse silently (#1974). Land the line in "
            + "packages/agent-org/host/ FIRST, then reinstall." }];
      }
      return [{ unit: state.unit, problem: "STALE",
        detail: "the installed copy differs from the one in the repository -- these are copies, not "
          + "symlinks, so a merged edit does NOT reach the host until it is reinstalled." }];
    }
    if (state.enabled === null && state.active === null) return [];
    if (endedOnPurpose(state)) return [];
    if (!state.unit.endsWith(".timer")) return longRunningDrift(state);
    if (state.enabled !== "enabled") {
      return [{ unit: state.unit, problem: "NOT ENABLED",
        detail: `systemd says \`${state.enabled}\` -- it will not come back after a reboot.` }];
    }
    if (state.active !== "active" && state.active !== "activating") {
      // THE ONE THAT ACTUALLY HAPPENED, and the one a single "is it on?" boolean would have missed:
      // `enable` without `--now` leaves a timer enabled and not running, with no NEXT and no LAST.
      return [{ unit: state.unit, problem: "ENABLED BUT NOT RUNNING",
        detail: `systemd says \`${state.active}\` -- enabled without \`--now\`, so it has no next firing. `
          + "This is the state a11ign-corpus-snapshot.timer sat in for nine days." }];
    }
    return [];
  });
}

/**
 * A timer systemd reports `disabled` whose window record says it ended itself: expected, so not a finding (#2971).
 * @param state the object with `enabled`, `windowEnded`
 * @param state.enabled the object with `enabled`, `windowEnded`
 * @param state.windowEnded the object with `enabled`, `windowEnded`
 */
export const endedOnPurpose = (state: { enabled: string | null; windowEnded?: WindowEnd | null; }) => state.enabled === "disabled" && Boolean(state.windowEnded);

/**
 * A SHIPPED SERVICE WHOSE LAST RUN FAILED (HEY-35). A timer stays `active` while the service it starts fails every time, so no other finding here sees it: a janitor that had never run read as a
 * host with nothing wrong. `manualFix`, because no install clears it. `units` are the names to ask about, through `systemctl`.
 */
export function failedUnits(units: readonly string[], systemctl: (args: string[]) => string = defaultSystemctl): Finding[] {
  return units.filter((unit) => unit.endsWith(".service") && ask(systemctl, "is-failed", unit) === "failed")
    .map((unit) => ({ unit, problem: "UNIT FAILED", manualFix: true, detail: `its last run failed: read \`journalctl --user -u ${unit}\`. NOT fixed by the remedy: the finding goes when a run succeeds.` }));
}

/**
 * A LONG-RUNNING SERVICE THAT IS NOT RUNNING (#3025), in words that say what it MEANS: no firing is missed when it is off, a conversation is.
 * The two states a timer reports apart stay apart (`enabled` and `active` are different questions), and `activating` is NOT read as running:
 * for a `Restart=on-failure` service it is the wait between a crash and the next start, which is a crash loop and not a listener.
 * @param state @returns {Finding[]}
 */
function longRunningDrift(state: ReturnType<typeof unitState>): Finding[] {
  if (state.enabled !== "enabled") {
    return [{ unit: state.unit, problem: "LISTENER NOT ENABLED",
      detail: `systemd says \`${state.enabled}\` -- no clock starts this service, so nothing will start it after a reboot, `
        + "and `host:install` is what runs `enable --now` on it." }];
  }
  if (state.active === "active") return [];
  return [{ unit: state.unit, problem: "LISTENER ENABLED BUT NOT RUNNING",
    detail: `systemd says \`${state.active}\` -- messages sent to the bot are not being read. \`activating\` is a crash-restart loop and \`failed\` after `
      + "exit 2 is a refusal (config, secrets, nobody paired, lock held, a second poller): `journalctl --user -u " + state.unit + "` says which, and "
      + "`host:install` will not fix a refusal." }];
}

/**
 * ONE UNIT'S THREE ANSWERS, as data rather than as a sentence.
 *
 * `enabled` and `active` are SEPARATE FIELDS and not one boolean, because that is precisely the
 * distinction `a11ign-corpus-snapshot.timer` fell through: `is-enabled` said `enabled` and `is-active`
 * said `inactive`, and a single "is it on?" flag would have had to pick one and would have picked wrong.
 *
 * @param unit the string
 * @param [deps]
 * @returns
 */
export function unitState(unit: string, deps: ShippedDeps & {
    shippedDir?: string; installedDir?: string;
    read?: typeof readFileSync; exists?: typeof existsSync;
    systemctl?: (args: string[]) => string;
} = {}): {
    unit: string; present: boolean; current: boolean | null; identityRevert: string[];
    enabled: string | null; active: string | null; windowEnded?: WindowEnd | null;
} {
  const { installedDir = INSTALLED_DIR, read = readFileSync, exists = existsSync, systemctl = defaultSystemctl } = deps;
  const installedPath = join(installedDir, unit);
  const present = exists(installedPath);
  const shippedText = shippedUnitText(unit, deps);
  const installedText = present ? textOf(installedPath, read) : null;
  // NULL, NOT FALSE, when it is not installed. "the copy differs" and "there is no copy" are different
  // findings with different remedies, and collapsing them would report the missing unit twice.
  const current = present ? shippedText !== null && shippedText === installedText : null;
  const identityRevert = installedOnlyIdentity(shippedText, installedText);
  if (!startedByEnable(unit, unitPrefix(deps))) {
    return { unit, present, current, identityRevert, enabled: null, active: null };
  }
  const asked = { enabled: ask(systemctl, "is-enabled", unit), active: ask(systemctl, "is-active", unit) };
  // Only a TIMER can end itself on purpose (#2971); a listener that is off is off by accident or by deleting the key.
  if (!unit.endsWith(".timer")) return { unit, present, current, identityRevert, ...asked };
  return { unit, present, current, identityRevert, ...asked, windowEnded: windowEnd(unit, deps) };
}

/**
 * THE `GH_CONFIG_DIR` LINES `host:install` WOULD DELETE -- installed on the host, absent from the
 * repository. This direction and not the other: the reverse (shipped, not installed) is a drift the
 * remedy FIXES, and only this one is a drift the remedy CAUSES.
 *
 * ONLY WHEN THE REPOSITORY DECLARES NO ACCOUNT AT ALL (#2332). A shipped unit that names a DIFFERENT one
 * is a reviewed decision the install carries out, not an identity the host holds and the repository forgot:
 * the corpus release moving from the person's config to `a11ign-ai-leads` is exactly that, and shouting
 * "DO NOT RUN THE REMEDY" at the one command that lands it would train a reader to ignore the shout.
 * @param shippedText @param {string | null} installedText @returns {string[]}
 */
function installedOnlyIdentity(shippedText: string | null, installedText: string | null): string[] {
  const shipped = new Set(identityLines(shippedText));
  if (shipped.size > 0) return [];
  return identityLines(installedText);
}

/** @param text @returns {string[]} */
function identityLines(text: string | null): string[] {
  return [...new Set(identityDeclarations(text).map(({ line }) => line))];
}

/**
 * THE END A TIMER WAS DESIGNED TO COME TO (#2971), read from the window's own record rather than from the timer's name.
 *
 * `a11ign-shadow-window.timer` disables ITSELF (`shadow-window.ts`'s `endWindow`) after appending a `stop` row to the diff record its
 * service names with `--record=`, and `disable --now` is also how it is kept stopped on purpose. Reading that as `NOT ENABLED` woke
 * `orchestrator` every tick and offered `host:install` (`enable --now`) as the remedy for a timer somebody stopped.
 *
 * NO FALLBACK AND NO NAME (chairman, 2026-09-24): the record is found through the timer's `Requires=` service and that service's
 * `ExecStart`, so a timer that names no record is never excused, and a window that is armed again is seen again -- a marker whose T0 is
 * LATER than the stop means the stop is history. `null` is "not ended", and also "could not tell": an unreadable or unparsable record or
 * marker keeps the finding, because excusing a timer on a reading nobody could make is the substitution this file warns about.
 * @param unit @param {ShippedDeps & { read?: typeof readFileSync, markerPath?: string }} deps @returns {WindowEnd | null}
 */
export function windowEnd(unit: string, deps: ShippedDeps & { read?: typeof readFileSync; markerPath?: string; } = {}): WindowEnd | null {
  const { read = readFileSync, markerPath = stateEntryPath(SHADOW_WINDOW_MARKER_NAME) } = deps;
  const recordPath = windowRecordPath(unit, deps);
  const recordText = recordPath === null ? null : textOf(recordPath, read);
  const stop = recordText === null ? null : lastStopRow(recordText);
  if (stop === null) return null;
  const markerText = textOf(markerPath, read);
  if (markerText === null) return stop;
  const t0 = Date.parse(parsedOrNull(markerText)?.t0);
  return Number.isNaN(t0) || t0 > Date.parse(stop.at) ? null : stop;
}

/** The LAST `stop` row of a JSONL record, or null when there is none or a line is not JSON (a record that cannot be counted is not read). @param {string} text @returns {WindowEnd | null} */
function lastStopRow(text: string): WindowEnd | null {
  const rows = text.split("\n").filter((line) => line.trim() !== "").map(parsedOrNull);
  if (rows.includes(null)) return null;
  const stop = rows.filter((row) => row?.kind === "stop").pop();
  return stop === undefined || Number.isNaN(Date.parse(stop.at)) ? null
    : { cause: String(stop.cause), ticks: Number(stop.ticks), at: String(stop.at) };
}

/** @param text @returns {any} the parsed JSON, or null when it is not JSON */
function parsedOrNull(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The `--record=` of the service a timer `Requires=`, or null when the unit is no timer or names none. @param {string} unit @param {ShippedDeps} deps @returns {string | null} */
function windowRecordPath(unit: string, deps: ShippedDeps): string | null {
  if (!unit.endsWith(".timer")) return null;
  const service = /^Requires\s*=\s*(\S+\.service)\s*$/m.exec(String(shippedUnitText(unit, deps) ?? ""))?.[1];
  if (service === undefined) return null;
  return /--record=(\S+)/.exec(execCommands(String(shippedUnitText(service, deps) ?? "")).join("\n"))?.[1] ?? null;
}

/**
 * DOES THIS MACHINE RUN SYSTEMD USER UNITS AT ALL?
 *
 * The gate that keeps this check honest, and it was missing from the first version of this file -- whose
 * own comment already claimed the property. Run on the Mac this was written on, that version reported all
 * six shipped units "NOT INSTALLED", which is true and completely useless: a developer checkout is not a
 * host that failed to install anything, and a check that fires on every laptop is one somebody silences
 * within a day, taking the real finding with it.
 *
 * `systemctl --user show-environment` is the probe rather than `which systemctl`, because the binary
 * exists on machines with no user manager running (a container, a CI runner) and answers there too.
 */
export function systemdUserAvailable(systemctl: (args: string[]) => string = defaultSystemctl) {
  try {
    systemctl(["show-environment"]);
    return true;
  } catch {
    return false;
  }
}

/** `git config --global`'s file: where the credential helper and a person's `user.*` would be set. */
export const GLOBAL_GITCONFIG = `${process.env.HOME ?? ""}/.gitconfig`;

/** The file every interactive agent shell reads first, and so the one place its `NODE_COMPILE_CACHE` can come from (#2552). */
export const GLOBAL_ZSHENV = `${process.env.HOME ?? ""}/.zshenv`;

/** The wrapper of the activated code host, for a caller that cannot go on without one: refused by name when the code host installs none. */
export function requiredWrapper(): CodeHostWrapper {
  const wrapper = wrapperOf();
  if (wrapper === null) throw new Error("the code host installs no routing wrapper, so there is none to write");
  return wrapper;
}

/**
 * THE ROUTING WRAPPER IS THE CODE HOST PLUGIN'S (A11-160): the text, the install target and the rules about writing it are asked of the wrapper of the code host this process activated, or of `deps.wrapper`
 * (a test's). `null` is a code host that installs none, which this host then owns no `gh` file for.
 */
export function wrapperOf({ wrapper }: { wrapper?: CodeHostWrapper } = {}): CodeHostWrapper | null {
  return wrapper ?? activeCodeHost().wrapper ?? null;
}

/** A file an install owns: where it goes, what it must hold, and `moved`, the line an install says beside its own when replacing the file is worth one. */
export type OwnedIdentityFile = { label: string; target: string; mode: number; expected: string | null; moved?: string; };

/**
 * The seat wrapper as an owned file. OWNED ONLY WHERE THE CALLER MEANT THE REAL HOST: a caller that moved `scriptDir` (a fixture) and named no
 * `seatDir` is not asking about the real home's `~/.opencode/bin`, and owning it would let a test overwrite the wrapper every pane runs.
 * @returns
 */
export function seatWrapperFiles(deps: ShippedDeps & { scriptDir?: string; seatDir?: string; }): { label: string; target: string; mode: number; expected: string | null; }[] {
  if (deps.seatDir === undefined && deps.scriptDir !== undefined) return [];
  const dir = deps.seatDir ?? seatWrapperDirectory(deps);
  return [{ label: "claude seat wrapper", target: join(dir, "claude"), mode: 0o755, expected: shippedScriptText("claude", deps) }];
}

/**
 * `git config --file <path> --get-all <key>`, or `null` when git could not read it. Exit 1 is git's "no such
 * key", which is an answer (an empty list) and not a failure.
 * @param path @param {string} key @returns {string[] | null}
 */
export function defaultGitConfig(path: string, key: string): string[] | null {
  try {
    return execFileSync("git", ["config", "--file", path, "--get-all", key], { encoding: "utf8", env: sandboxGitEnv() })
      .split("\n").slice(0, -1); // the newline after the last value; an EMPTY value is a real line and must survive
  } catch (cause) {
    return (cause as { status?: number }).status === 1 ? [] : null;
  }
}

export function readZshenv(zshenvPath: string, read: typeof readFileSync): { text: string } | { unreadable: string } {
  try {
    return { text: String(read(zshenvPath, "utf8")) };
  } catch (cause) {
    return { unreadable: `it could not be read (${cause instanceof Error ? cause.message : cause})` };
  }
}

/**
 * The value of the LAST `export NODE_COMPILE_CACHE=` line in a `.zshenv` (the one zsh leaves in force), or
 * `null` when there is none. Comments are skipped, and one surrounding pair of quotes is dropped.
 * @param text @returns {string | null}
 */
export function zshenvCompileCache(text: string): string | null {
  const values = text.split("\n").flatMap((line) => {
    const declared = /^\s*export\s+NODE_COMPILE_CACHE=(.*?)\s*$/.exec(line);
    return declared ? [declared[1].replace(/^(["'])(.*)\1$/, "$2")] : [];
  });
  return values.at(-1) ?? null;
}

/** @param unit @param {string} why @returns {Finding} */
export function zshenvNote(unit: string, why: string): Finding {
  return { unit, problem: "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME",
    detail: `${why}, so \`tsc\`/\`eslint\`/\`rstest\` in an agent session write the compile cache under /tmp, one `
      + "entry per file per checkout path. Not a failure, and `host:install` will not change it: add "
      + "`export NODE_COMPILE_CACHE=\"$HOME/.cache/node-compile-cache\"` to it (#2458, docs/known-gaps.md §50)." };
}

/**
 * WHETHER A PANE'S SHELL REACHES THE SEAT WRAPPER (a11ign#4823), reported and NEVER a failure, for `compileCacheNotes`'s reason: the remedy is
 * the PATH in a person's dotfile, which `host:install` must not edit. A wrapper that is installed and shadowed is the vacuous form of this
 * guard (every comparison of its bytes is clean and no seat is switched), so the resolution itself is read. `resolve` is `null` for "could not
 * be asked", which is its own reading and never "resolved to something else".
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.seatDir the string
 * @param deps.resolve `resolve` is `null` for "could not be asked", which is its own reading and never "resolved to something else".
 */
export function seatWrapperNotes({ host, seatDir, resolve = zshResolvesClaude }: { host?: HostConfig; seatDir?: string; resolve?: () => string | null; } = {}): Finding[] {
  const target = join(seatDir ?? seatWrapperDirectory({ host }), "claude");
  const found = resolve();
  if (found === target) return [];
  const reading = found === null ? "could not be asked what `claude` resolves to" : `resolves \`claude\` to ${found}`;
  return [{ unit: target, problem: "A PANE'S SHELL MAY NOT RUN THE claude SEAT WRAPPER",
    detail: `\`zsh -c 'command -v claude'\` ${reading}, not the wrapper, so a restored standing seat starts without \`--settings\` and keeps its `
      + "auto-memory. Not a failure, and `host:install` will not change it: the directory must come before `~/.local/bin` in the PATH `~/.zshenv` sets." }];
}

/**
 * Where the `claude` seat wrapper is installed: the first directory on a pane's PATH, which is `~/.opencode/bin` (`~/.zshenv` puts it ahead of
 * `~/.local/bin`). NOT `binDir`: `~/.local/bin/claude` is a symlink into `~/.local/share/claude/versions/<v>` and the CLI's self-update rewrites
 * it, so a wrapper installed there is replaced by the next update, and the wrapper execs that symlink to follow one.
 * @param deps @returns {string}
 */
function seatWrapperDirectory(deps: ShippedDeps): string {
  return join((deps.host ?? homeHostConfig()).home, ".opencode", "bin");
}

/** What a pane's shell resolves `claude` to: `zsh -c` reads `~/.zshenv`, where the PATH is set. `null` when it could not be asked. @returns {string | null} */
function zshResolvesClaude(): string | null {
  try {
    return execFileSync("zsh", ["-c", "command -v claude"], { encoding: "utf8", timeout: 10_000 }).trim() || null;
  } catch {
    return null;
  }
}

/** The finding when some runner is behind, which is the signal. @param {ReturnType<typeof readToolVersionAgreement>} reading @returns {Finding[]} */
export function toolVersionFindings(reading: ReturnType<typeof readToolVersionAgreement>): Finding[] {
  if (reading === null || reading.result.signals.length === 0) return [];
  return [{ unit: "atomaut versions", problem: "RUNNERS NOT ON THE NEWEST RELEASE", runnerVersions: true, detail: agreementReport(reading.result, reading.now) }];
}

export const defaultSystemctl = (args: string[]) =>
  execFileSync("systemctl", ["--user", ...args], { encoding: "utf8" });
