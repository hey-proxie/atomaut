/**
 * The host settings a session runs under, which `host:check` reads and cannot change: the permission posture of the org, and the effort each declared model is set to in `~/.claude/settings.json`.
 */
import { readFileSync, existsSync } from "node:fs";
import { CLAUDE_EFFORTS, DECLARED_CLAUDE_MODELS } from "../worker-profile.ts";
import { type Finding } from "./host-drift-findings-and-notes.ts";

/**
 * THE PERMISSION POSTURE, which is a host fact exactly as much as an installed timer is.
 *
 * MEASURED 2026-09-21. `orchestrator` did every step of the corpus backup, reached the upload, and
 * STOPPED: its own permission classifier refused the publish as "Modify Shared Resources". It could not
 * ask a human either -- `agentArgs` removes `AskUserQuestion` on purpose (#1744), because a session that
 * stops to ask is one herdr reports as `blocked` and nothing can wake. So the org was configured to be
 * UNABLE TO ACT AND UNABLE TO ASK, on exactly the class of operation that matters.
 *
 * WHY THE FLAG DID NOT COVER IT. `agentArgs` passes `--dangerously-skip-permissions`, but only on
 * `herdr agent start` -- when a session does not yet exist. herdr RESUMES one that does, as a bare
 * `claude --resume <uuid>` with no flags, and it re-resumes every session when it restarts itself: all
 * six came back at 18:47:27 that day in one instant, in auto mode. A LAUNCH FLAG CANNOT HOLD A POSTURE
 * ACROSS A RESUME, so the org silently reverted every time herdr bounced.
 *
 * USER-LEVEL SETTINGS ARE THE FIX AND PROJECT-LEVEL CANNOT SUBSTITUTE. `permissions.defaultMode` in
 * `~/.claude/settings.json` is read at process start, so a resume picks it up. The same key in the
 * repository's own `.claude/settings.json` does NOTHING -- verified twice here before the user-level one
 * was tried -- and that is correct design rather than a gap: a project file that could grant itself
 * bypass would make cloning a repository an escalation.
 *
 * SO THIS CHECKS AND CANNOT FIX. The file is outside the repository, which is exactly why it needs a
 * check: nothing here can enforce it, and nothing here would have noticed it revert.
 * A file that cannot be parsed does not say `default`, so its posture is reported as unknown rather than wrong.
 * @param [deps]
 * @param deps.settingsPath the string
 * @param deps.read the read
 * @param deps.exists the exists
 */
export function permissionModeDrift({ settingsPath = `${process.env.HOME ?? ""}/.claude/settings.json`,
  read = readFileSync, exists = existsSync }: { settingsPath?: string; read?: typeof readFileSync; exists?: typeof existsSync; } = {}): Finding[] {
  if (!exists(settingsPath)) return absentSettingsFindings();
  const parsed = defaultModeOf(settingsPath, read);
  if ("cause" in parsed) return unparsedSettingsFindings(parsed.cause);
  return modeFindings(parsed.mode);
}

const SETTINGS_NAME = "~/.claude/settings.json";

const PERMISSION_REMEDY = "Set `permissions.defaultMode` to \"bypassPermissions\". A launch flag does not survive "
  + "herdr resuming the session, so this file is the only thing that holds.";

/** @returns the finding for a settings file that is not there */
function absentSettingsFindings(): Finding[] {
  return [{ unit: SETTINGS_NAME, problem: "NO SETTINGS FILE",
    detail: `absent, so every session runs under the default classifier. ${PERMISSION_REMEDY}` }];
}

/**
 * The `defaultMode` the settings file names, or the cause of a read that failed: a file that cannot be parsed does not say `default`.
 * @param settingsPath the settings file
 * @param read reads the settings file
 */
function defaultModeOf(settingsPath: string, read: typeof readFileSync): { mode: unknown } | { cause: unknown } {
  try {
    return { mode: JSON.parse(String(read(settingsPath)))?.permissions?.defaultMode ?? null };
  } catch (cause) {
    return { cause };
  }
}

function unparsedSettingsFindings(cause: unknown): Finding[] {
  return [{ unit: SETTINGS_NAME, problem: "UNREADABLE",
    detail: `could not be parsed (${(cause as Error).message}), so the permission posture `
      + "is UNKNOWN rather than wrong. Fix the JSON first." }];
}

function modeFindings(mode: unknown): Finding[] {
  if (mode === "bypassPermissions") return [];
  return [{ unit: SETTINGS_NAME, problem: "ORG IS IN AUTO MODE",
    detail: `permissions.defaultMode is ${mode === null ? "unset" : `\`${mode}\``}. Sessions cannot act `
      + "on shared resources and cannot ask either (AskUserQuestion is removed by agentArgs, #1744), so "
      + `they stop mid-task with no signal. ${PERMISSION_REMEDY}` }];
}

/**
 * THE EFFORT SETTING THAT GOES WITH A MODEL IS HOST STATE TOO (#2783). `modelSettings.<model id>.effortLevel` in
 * `~/.claude/settings.json` is keyed by the exact model id, so moving the org to a new model drops every session to that
 * model's default effort until somebody adds the entry -- and nothing in the repository recorded that anybody had.
 * Checked against `DECLARED_CLAUDE_MODELS`: a declared model whose entry is missing, unrecognised or LOWER is a finding;
 * higher is not (nobody is hurt by more effort than the org asked for).
 *
 * CHECKS AND CANNOT FIX, for `permissionModeDrift`'s reason: the file is outside the repository. An absent or
 * unparseable file is `permissionModeDrift`'s finding and is not repeated here -- it already says the posture is
 * unknown, and a second copy would only send a reader to the same file twice.
 * @param [deps]
 * @param deps.settingsPath the string
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.declared the Record
 * @returns
 */
export function modelEffortDrift({ settingsPath = `${process.env.HOME ?? ""}/.claude/settings.json`,
  read = readFileSync, exists = existsSync, declared = DECLARED_CLAUDE_MODELS }: {
        settingsPath?: string; read?: typeof readFileSync; exists?: typeof existsSync;
        declared?: Record<string, { id: string; effortLevel: string; }>;
    } = {}): Finding[] {
  if (!exists(settingsPath)) return [];
  const entries = modelSettingsOf(settingsPath, read);
  if (entries === null) return [];
  return effortFindings(declared, entries);
}

/**
 * The `modelSettings` the settings file holds, or `null` when it cannot be read: an unreadable file is `permissionModeDrift`'s finding.
 * @param settingsPath the settings file
 * @param read reads the settings file
 */
function modelSettingsOf(settingsPath: string, read: typeof readFileSync) {
  try {
    return JSON.parse(String(read(settingsPath)))?.modelSettings ?? {};
  } catch {
    return null;
  }
}

function effortFindings(declared: Record<string, { id: string; effortLevel: string; }>, entries: NonNullable<ReturnType<typeof modelSettingsOf>>): Finding[] {
  return Object.entries(declared).flatMap(([alias, { id, effortLevel }]) => {
    const has = entries?.[id]?.effortLevel;
    if (effortRank(has) >= effortRank(effortLevel)) return [];
    return effortNotSetFindings({ alias, id, effortLevel, has });
  });
}

function effortRank(level: unknown): number {
  return CLAUDE_EFFORTS.indexOf((level as never));
}

function effortNotSetFindings({ alias, id, effortLevel, has }: { alias: string; id: string; effortLevel: string; has: unknown; }): Finding[] {
  const found = has === undefined ? "has no entry" : `is ${JSON.stringify(has)}`;
  return [{ unit: "~/.claude/settings.json", problem: `EFFORT NOT SET FOR ${id}`,
    detail: `modelSettings.${id}.effortLevel ${found}, and the org declares \`${effortLevel}\` for \`${alias}\` `
      + "(worker-profile.ts `DECLARED_CLAUDE_MODELS`), so sessions on it run at the model's default effort. "
      + `Add \`"modelSettings": { "${id}": { "effortLevel": "${effortLevel}" } }\` by hand: this check cannot fix a `
      + "file outside the repository." }];
}
