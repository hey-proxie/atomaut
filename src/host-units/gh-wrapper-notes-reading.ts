/**
 * Split out of `src/host-units/gh-wrapper-and-notes.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: IdentityInstall, WrapperWrite, ghWrapperDivergence, installOwnedFile, lastModelIn, modelOfLine, noteRefusal, parsedOrRefused, rerenderFindings, rerenderGhWrapper, tickRerenderGhWrapper, toolVersionNotes, windowEndNotes, writeGhWrapper, writeIdentityFile, writeOwnedFile, writeShippedWrapper. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, mkdirSync, writeFileSync, renameSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { agreementReport } from "../lib/tool-version-agreement.ts";
import { HostConfigRefusal, homeHostConfig } from "../host-config.ts";
import {
  endedOnPurpose, ownedIdentityFiles, readToolVersionAgreement, requiredWrapper, type Finding,
  unitState, wrapperFile, wrapperOf,
} from "./host-drift-findings-and-notes.ts";
import {
  shippedUnitNames, textOf, type HostConfig,
} from "./shipped-unit-texts-and-declarations.ts";
import { keepPrevious, textIfThere } from "./keep-previous.ts";

/** The reading when no runner is behind: reported, never a failure, and never silent (an unreadable runner is named). @param {ReturnType<typeof readToolVersionAgreement>} reading @returns {Finding[]} */
export function toolVersionNotes(reading: ReturnType<typeof readToolVersionAgreement>): Finding[] {
  if (reading === null || reading.result.signals.length > 0) return [];
  return [{ unit: "atomaut versions", problem: "READING", detail: agreementReport(reading.result, reading.now) }];
}

/**
 * WHY A DISABLED TIMER IS QUIET (#2971): `unitDrift` says nothing about it, and silence would read the same as a timer nobody looked at.
 * @param [deps] @returns {Finding[]}
 */
export function windowEndNotes(deps: Parameters<typeof unitState>[1] = {}): Finding[] {
  return shippedUnitNames(deps).filter((unit) => unit.endsWith(".timer")).map((unit) => unitState(unit, deps))
    .filter(endedOnPurpose).map((state) => ({ unit: state.unit, problem: "EXPECTED DISABLED -- ITS WINDOW ENDED",
      detail: `its window record holds a \`stop\` row (${state.windowEnded?.cause}, ${state.windowEnded?.ticks} ticks, ${state.windowEnded?.at}) `
        + "and no marker newer than it, so `disabled` is where it was meant to end. Not a failure: `host:install` skips it "
        + "(`SKIPPED -- its window ended`), and it is armed again by `shadow-window.ts --arm`, after which this note goes and `NOT ENABLED` returns if it is still off." }));
}

export type IdentityInstall = {
  where: NonNullable<Parameters<typeof ownedIdentityFiles>[0]>; wrapper: CodeHostWrapper | null; gh: string | null; onlyChanged: boolean; allowNoApps: boolean;
  mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; out: (line: string) => void;
};

export function installOwnedFile({ label, target, mode, expected, moved }: ReturnType<typeof ownedIdentityFiles>[number], install: IdentityInstall): string[] {
  if (expected === null) throw new Error(`cannot install ${label}: the shipped copy could not be read`);
  const { where, write, out } = install;
  const previous = textIfThere(target, where.read);
  if (install.onlyChanged && previous === expected) return [];
  writeIdentityFile({ target, mode, text: expected }, install);
  // KEPT AFTER THE WRITE, so a `gh` wrapper that `writeGhWrapper` refuses leaves no copy beside a file that was not replaced (A11-354).
  keepPrevious(target, { previous, next: expected }, { read: where.read, write, mode, out: (line) => out(`${line}\n`) });
  out(`installed ${target}\n`);
  if (moved !== undefined) out(`${moved}\n`);
  return [target];
}

function writeIdentityFile(file: { target: string; mode: number; text: string; }, { where, wrapper, gh, allowNoApps, mkdir, write, chmod, rename }: IdentityInstall): void {
  const writers = { mkdir, write, chmod, rename };
  if (wrapper !== null && file.target === gh) writeGhWrapper({ ...file, ...writers, host: where.host ?? homeHostConfig(), allowNoApps, read: where.read, wrapper });
  else writeOwnedFile({ ...file, ...writers });
}

export function noteRefusal(refused: string[], error: unknown): string[] {
  refused.push(String((error as Error)?.message ?? error));
  return [];
}

export type WrapperWrite = Pick<Parameters<typeof writeGhWrapper>[0], "host" | "read" | "wrapper">;

export function writeShippedWrapper({ target, mode, expected }: ReturnType<typeof wrapperFile>, writeDeps: WrapperWrite): string {
  if (expected === null) throw new Error("the shipped copy could not be read");
  writeGhWrapper({ target, mode, text: expected, ...writeDeps });
  return target;
}

/**
 * What is wrong with the installed `gh` wrapper, said as a reason, or `null` when it is the one `host.json` declares: no file, a file that is not the shipped
 * rendering of the declaration, or a table that names no App while the host declares one. The reason says which, so `doctor` and the start-up can name the fix.
 * A code host with no wrapper has nothing to diverge from.
 * @param [deps] @returns {string | null}
 */
export function ghWrapperDivergence(deps: Parameters<typeof ownedIdentityFiles>[0] & { read?: typeof readFileSync } = {}): string | null {
  const wrapper = wrapperOf(deps);
  if (wrapper === null) return null;
  const host = deps.host ?? homeHostConfig();
  const { read = readFileSync } = deps;
  const { target } = wrapperFile(wrapper, { ...deps, host });
  return wrapper.divergence(wrapperInputsOf(host), { target, installed: textOf(target, read) });
}

/**
 * THE TICK'S TURN AT IT, as `host:check --json` notes: `[]` when nothing was written. A render that REFUSES (a `host.json` the tool cannot read, a template with a placeholder no value
 * fills) is said as a note and never thrown, because the gate reads this process and an exception here would make every tick report the host as unaskable.
 * @param [deps] @returns {Finding[]}
 * @param deps.err the err
 */
export function tickRerenderGhWrapper({ err = (line) => process.stderr.write(line), ...deps }: Parameters<typeof rerenderGhWrapper>[0] & { err?: (line: string) => void; } = {}): Finding[] {
  try {
    return rerenderFindings(rerenderGhWrapper(deps), err);
  } catch (cause) {
    err(`could not re-render the gh wrapper: ${String((cause as Error)?.message ?? cause).split("\n")[0]}\n`);
    return [];
  }
}

function rerenderFindings(target: string | null, err: (line: string) => void): Finding[] {
  if (target === null) return [];
  err(`re-rendered ${target}: its identity block was not the one host.json declares (agent-org#790)\n`);
  return [{ unit: target, problem: "RE-RENDERED -- ITS IDENTITY DID NOT MATCH host.json",
    detail: "the installed `gh` carried a `github.identity` block other than the declared one, so this tick wrote it again from the shipped template (the same render `host:install` does "
      + "for this file) and touched no other file. Not a failure: it is what lets a merged switch take effect without anybody re-running `host:install`." }];
}

/**
 * Re-render `~/.local/bin/gh` when its identity block is not the one `host.json` declares, and say whether it did. The WHOLE wrapper is written, as `host:install` writes it (a half-patched
 * file is a wrapper nobody reviewed), but only when the identity block differs: any other divergence is still `host:check`'s to report and `host:install`'s to fix, so a release
 * that changed an unrelated line of the template does not have every tick racing to write it.
 *
 * NOT WRITTEN, each for its own reason: no wrapper installed (that is `NOT INSTALLED`, and a tick has no business creating the file every agent's PATH resolves); a shipped copy or a
 * template that cannot be rendered (`hostIdentityDrift` says `SHIPPED COPY UNREADABLE`, and an empty `gh` on every PATH is worse than a stale one); a wrapper with no identity block
 * on a host that declares no app (the two behave the same, so there is nothing to take effect). The wrapper says which of these an installed copy is (`identityStale`).
 * @param [deps]
 * @param deps.mkdir the mkdir
 * @param deps.write the write
 * @param deps.chmod the chmod
 * @param deps.rename the rename
 * @returns the path it wrote, or `null` when it wrote nothing
 */
export function rerenderGhWrapper({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, ...where }:
    Parameters<typeof ownedIdentityFiles>[0] & { mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; } = {}): string | null {
  const wrapper = wrapperOf(where);
  if (wrapper === null) return null;
  const { read = readFileSync } = where;
  const host = where.host ?? homeHostConfig();
  const { target, mode, expected } = wrapperFile(wrapper, { ...where, host });
  if (expected === null) return null;
  const installed = textOf(target, read);
  if (installed === null || !wrapper.identityStale(wrapperInputsOf(host), installed)) return null;
  // A11-84: a refusal THROWS, and `tickRerenderGhWrapper` says it as a note; the tick never passes `allowNoApps`.
  writeGhWrapper({ target, mode, text: expected, host, mkdir, write, chmod, rename, read, wrapper });
  return target;
}

/**
 * THE ONE WRITER OF `gh`: write the routing wrapper `text` to `target`, ATOMICALLY, or refuse and write nothing. The wrapper of the activated code host says whether it may (`refusal`: the text names no App
 * while `host` declares `github-apps` roles, would drop the Apps the installed copy names unless `allowNoApps`, runs its minter from a temporary directory, or, in a test run, is inside the real home's bin
 * directory). A refusal is a `HostConfigRefusal` and never a partial write. The tick turns it into a note, and the instance's start-up and `doctor` say it.
 */
export function writeGhWrapper({ target, mode, text, host, allowNoApps = false, under, realBin, wrapper = requiredWrapper(),
  mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, read = readFileSync }: {
    target: string; mode: number; text: string; host: Readonly<HostConfig>; allowNoApps?: boolean; under?: boolean; realBin?: string; wrapper?: CodeHostWrapper;
    mkdir?: typeof mkdirSync; write?: typeof writeFileSync; chmod?: typeof chmodSync; rename?: typeof renameSync; read?: typeof readFileSync;
  }): void {
  const refusal = wrapper.refusal({ inputs: wrapperInputsOf(host), target, text, installed: textOf(target, read), allowNoApps, ...(under === undefined ? {} : { under }), ...(realBin === undefined ? {} : { realBin }) });
  if (refusal !== null) throw new HostConfigRefusal("gh", `${refusal}, so ${target} is not written`, target);
  writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename });
}

/** One file, ATOMICALLY: a temp file in the same directory, then a rename. `hostIdentityInstall` and `rerenderGhWrapper` write through this one, so there is one definition of "installed". */
export function writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename }: { target: string; mode: number; text: string;
    mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; }): void {
  mkdir(dirname(target), { recursive: true });
  const temp = `${target}.installing`;
  write(temp, text);
  chmod(temp, mode);
  rename(temp, target);
}

export function parsedOrRefused(text: string, refusal: Error): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw refusal;
  }
}

/**
 * The model a transcript's LAST assistant message names, or `null` when none can be read. `<synthetic>` is Claude
 * Code's own placeholder for a message no model produced, so it never counts as the model that is running.
 * @param text the tail of a `.jsonl` transcript
 * @returns
 */
export function lastModelIn(text: string): string | null {
  const lines = text.split("\n");
  for (let lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
    const model = modelOfLine(lines[lineIndex]);
    if (model !== null) return model;
  }
  return null;
}

function modelOfLine(line: string): string | null {
  try {
    const model = JSON.parse(line)?.message?.model;
    return typeof model === "string" && model !== "<synthetic>" ? model : null;
  } catch {
    // The first line of a tail can start mid-record, and a line being written may be cut short: neither is a model.
    return null;
  }
}
