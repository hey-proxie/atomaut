/**
 * What systemd and the installed copies say about each shipped unit: the drift between the copies, the enabled and active states, the failed units, and whether systemd user units run here at all.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertServiceManagerAllowed } from "../../plugins/service-manager-under-tests.ts";
import { identityDeclarations, INSTALLED_DIR, shippedUnitText, startedByEnable, textOf, unitPrefix, type ShippedDeps } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding, WindowEnd } from "./finding-types.ts";
import { windowEnd } from "./unit-window-end.ts";

/**
 * A timer systemd reports `disabled` whose window record says it ended itself: expected, so not a finding (#2971).
 * @param state the object with `enabled`, `windowEnded`
 * @param state.enabled the object with `enabled`, `windowEnded`
 * @param state.windowEnded the object with `enabled`, `windowEnded`
 */
export const endedOnPurpose = (state: { enabled: string | null; windowEnded?: WindowEnd | null; }) => state.enabled === "disabled" && Boolean(state.windowEnded);

/**
 * THE FINDINGS, one line each, or an empty list when the host matches the repository.
 *
 * A HOST THAT CANNOT BE ASKED REPORTS NOTHING, and that is deliberate rather than lax. This runs in CI
 * and in every developer checkout, where `~/.config/systemd/user` does not exist and `systemctl --user`
 * is not a command -- and a check that cried "no timers installed!" on a Mac would be turned off within
 * a day, taking the real finding with it. The signal is a unit that IS shipped on a host that DOES run
 * systemd; everywhere else this is silent by construction.
 *
 * A stale copy whose only extra line names the account must not be fixed by the remedy: `host:install` copies the repository over the host and would delete that line, re-creating a silent failure. It is its own problem, not detail on a STALE, so it does not read as the ordinary case.
 * An enable without `--now` leaves a timer enabled and not running, with no next firing, which a single "is it on?" boolean would miss.
 * @param states the state of each shipped unit, as `unitState` reports it
 */
export function unitDrift(states: ReturnType<typeof unitState>[]): Finding[] {
  return (states ?? []).flatMap((state) => unitDriftOf(state));
}

function unitDriftOf(state: ReturnType<typeof unitState>): Finding[] {
  if (!state.present) {
    return [{ unit: state.unit, problem: "NOT INSTALLED",
      detail: `shipped in packages/agent-org/host/ and absent from ${INSTALLED_DIR}. It cannot run.` }];
  }
  if (state.current === false) return staleFindings(state);
  if (state.enabled === null && state.active === null) return [];
  if (endedOnPurpose(state)) return [];
  if (state.unit.endsWith(".socket")) return socketDrift(state);
  if (!state.unit.endsWith(".timer")) return longRunningDrift(state);
  return timerFindings(state);
}

function staleFindings(state: ReturnType<typeof unitState>): Finding[] {
  if (state.identityRevert?.length) {
    return [revertFinding(state)];
  }
  return [{ unit: state.unit, problem: "STALE",
    detail: "the installed copy differs from the one in the repository -- these are copies, not "
      + "symlinks, so a merged edit does NOT reach the host until it is reinstalled." }];
}

function revertFinding(state: ReturnType<typeof unitState>): Finding {
  return { unit: state.unit, problem: "STALE -- REINSTALLING WOULD REVERT AN IDENTITY",
    revertsIdentity: true,
    detail: `the installed copy carries \`${state.identityRevert.join("`, `")}\` and the repository's `
      + "does not, so `pnpm run host:install` would DELETE that line. The unit would then inherit "
      + "whatever account `gh` falls back to -- on this host a person's -- and spend a human's "
      + "rate limit until it ran out, then refuse silently (#1974). Land the line in "
      + "packages/agent-org/host/ FIRST, then reinstall." };
}

function timerFindings(state: ReturnType<typeof unitState>): Finding[] {
  if (state.enabled !== "enabled") {
    return [{ unit: state.unit, problem: "NOT ENABLED",
      detail: `systemd says \`${state.enabled}\` -- it will not come back after a reboot.` }];
  }
  if (state.active !== "active" && state.active !== "activating") {
    return [{ unit: state.unit, problem: "ENABLED BUT NOT RUNNING",
      detail: `systemd says \`${state.active}\` -- enabled without \`--now\`, so it has no next firing. `
        + "This is the state a11ign-corpus-snapshot.timer sat in for nine days." }];
  }
  return [];
}

/**
 * ONE UNIT'S THREE ANSWERS, as data rather than as a sentence.
 *
 * `enabled` and `active` are SEPARATE FIELDS and not one boolean, because that is precisely the
 * distinction `a11ign-corpus-snapshot.timer` fell through: `is-enabled` said `enabled` and `is-active`
 * said `inactive`, and a single "is it on?" flag would have had to pick one and would have picked wrong.
 *
 * It is null, not false, when the unit is not installed: a differing copy and a missing copy are different findings with different remedies.
 * @param unit the unit's file name, such as `x.timer`
 * @param deps the shipped and installed paths, the readers, and `systemctl`
 */
export function unitState(unit: string, deps: ShippedDeps & {
    shippedDir?: string; installedDir?: string;
    read?: typeof readFileSync; exists?: typeof existsSync;
    systemctl?: (args: string[]) => string;
} = {}): {
    unit: string; present: boolean; current: boolean | null; identityRevert: string[];
    enabled: string | null; active: string | null; windowEnded?: WindowEnd | null;
} {
  return unitStateOf(unit, deps);
}

type UnitStateDeps = NonNullable<Parameters<typeof unitState>[1]>;

function unitStateOf(unit: string, deps: UnitStateDeps): ReturnType<typeof unitState> {
  const { present, current, identityRevert } = installedCopyOf(unit, deps);
  if (!startedByEnable(unit, unitPrefix(deps))) {
    return { unit, present, current, identityRevert, enabled: null, active: null };
  }
  const asked = askSystemd(unit, deps);
  if (!unit.endsWith(".timer")) return { unit, present, current, identityRevert, ...asked };
  return { unit, present, current, identityRevert, ...asked, windowEnded: windowEnd(unit, deps) };
}

function installedCopyOf(unit: string, deps: UnitStateDeps): { present: boolean; current: boolean | null; identityRevert: string[]; } {
  const { installedDir = INSTALLED_DIR, read = readFileSync, exists = existsSync } = deps;
  const installedPath = join(installedDir, unit);
  const present = exists(installedPath);
  const shippedText = shippedUnitText(unit, deps);
  const installedText = present ? textOf(installedPath, read) : null;
  const current = present ? shippedText !== null && shippedText === installedText : null;
  const identityRevert = installedOnlyIdentity(shippedText, installedText);
  return { present, current, identityRevert };
}

function askSystemd(unit: string, deps: UnitStateDeps): { enabled: string | null; active: string | null; } {
  const { systemctl = defaultSystemctl } = deps;
  return { enabled: ask(systemctl, "is-enabled", unit), active: ask(systemctl, "is-active", unit) };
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
 * @param shippedText the shipped unit's text, or null when there is none
 * @param installedText the installed copy's text, or null when there is none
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
 * A SHIPPED SERVICE WHOSE LAST RUN FAILED (HEY-35). A timer stays `active` while the service it starts fails every time, so no other finding here sees it: a janitor that had never run read as a
 * host with nothing wrong. `manualFix`, because no install clears it. `units` are the names to ask about, through `systemctl`.
 */
export function failedUnits(units: readonly string[], systemctl: (args: string[]) => string = defaultSystemctl): Finding[] {
  return units.filter((unit) => unit.endsWith(".service") && ask(systemctl, "is-failed", unit) === "failed")
    .map((unit) => ({ unit, problem: "UNIT FAILED", manualFix: true, detail: `its last run failed: read \`journalctl --user -u ${unit}\`. NOT fixed by the remedy: the finding goes when a run succeeds.` }));
}

/**
 * `systemctl` answers on stdout AND exits non-zero for the interesting answers -- `is-active` exits 3 for
 * `inactive`, `is-enabled` exits 1 for `disabled`. Reading only the exit code loses the word, and letting
 * the throw escape would turn "this timer is off", the finding, into a crash.
 * @param systemctl the function that runs `systemctl` with an argument list
 * @param verb the verb to ask, such as `is-active`
 * @param unit the unit's name
 * @returns the word systemd used, or null when systemd could not be asked at all
 */
export function ask(systemctl: (args: string[]) => string, verb: string, unit: string): string | null {
  try {
    return systemctl([verb, unit]).trim() || null;
  } catch (error) {
    const out = String((error as { stdout?: unknown })?.stdout ?? "").trim();
    return out === "" ? null : out;
  }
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
 * The finding for a socket that is not enabled. An install leaves a socket that listens alone, so for one the finding names the command.
 * @param state what systemd says of the socket
 */
function socketNotEnabled(state: ReturnType<typeof unitState>): Finding {
  const listening = state.active === "active";
  const remedy = listening ? `\`systemctl --user enable ${state.unit}\` enables it: \`host:install\` leaves a socket that listens alone.` : "`host:install` enables it.";
  return { unit: state.unit, problem: "SOCKET NOT ENABLED", ...(listening ? { manualFix: true } : {}),
    detail: `systemd says \`${state.enabled}\` -- it will not hold its port after a reboot, so a connection that arrives while its service restarts is refused. ${remedy}` };
}

/**
 * A SOCKET THAT DOES NOT HOLD ITS PORT (HEY-414). Its service still listens by itself, so nothing is down: what is lost is that the port stays open while that service restarts.
 * @param state what systemd says of the socket
 */
function socketDrift(state: ReturnType<typeof unitState>): Finding[] {
  if (state.enabled !== "enabled") return [socketNotEnabled(state)];
  if (state.active === "active") return [];
  return [{ unit: state.unit, problem: "SOCKET ENABLED BUT NOT LISTENING",
    detail: `systemd says \`${state.active}\` -- its port is not held, so a connection that arrives while its service restarts is refused. \`journalctl --user -u ${state.unit}\` says why.` }];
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
 * @param systemctl the function that runs `systemctl` with an argument list
 */
export function systemdUserAvailable(systemctl: (args: string[]) => string = defaultSystemctl) {
  try {
    systemctl(["show-environment"]);
    return true;
  } catch {
    return false;
  }
}

export const defaultSystemctl = (args: string[]) => {
  assertServiceManagerAllowed("systemctl", ["--user", ...args]);
  return execFileSync("systemctl", ["--user", ...args], { encoding: "utf8", ...(args[0] === "reset-failed" ? { stdio: "pipe" as const } : {}) });
};
