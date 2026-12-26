// @ts-check
/**
 * Reads nothing when imported: the project declaration is read when a body is checked. Several tests import this
 * into a scratch directory that has no project declaration, and a read at import would refuse there.
 */

import { homeProjectDeclaration } from "../project/project-config.ts";
import { GENERIC_LEAK_PATTERNS } from "./guards/generic-leak-patterns.ts";
import type { LeakPattern } from "./guards/generic-leak-patterns.types.ts";
import type { LeakFound, Offender } from "./leak-patterns.types.ts";
export {GENERIC_LEAK_PATTERNS} from "./guards/generic-leak-patterns.ts";



/**
 * The local VM host-only bridge's one `/24`, which CLAUDE.md documents as a `capture:check` command and which is
 * reachable from nowhere but the one Mac it runs on. A tracker body exempts this value everywhere it appears, so it is
 * kept to this one `/24`: refusing every row that quotes the documented command is a guard people route around, and a
 * broader exemption is a decision for the project owner, never a local tweak.
 */
const TRACKER_EXEMPT_IPV4_PREFIX = "192.168.64.";

/**
 * THROWS if a `gh` argv carries a body with a leak in it. It is wired into the spawn helpers rather than the call sites,
 * because guarding the helper covers every call its consumers make and every call added later, where a per-call-site edit
 * covers only the calls that exist today. It throws rather than returning a reason, since a spawn helper's callers expect
 * output or an exception, and a returned refusal string would be written into the tracker as the body.
 * @param command the program the spawn helper runs; only `gh` is checked
 * @param commandArguments the argv the spawn helper runs it with
 */
export function assertNoLeakInArgv(command: string, commandArguments: string[]): void {
  if (command !== "gh") return;
  const body = bodyFromArgv(commandArguments);
  if (body === null) return;
  const reason = leakRefusalReason(body);
  if (reason) throw new Error(reason);
}

/**
 * The body a `gh` argv carries, or `null` when it carries none. It is keyed on the body flag, never on the call's shape,
 * because a guard whose population is defined by how a call is written is routed around by writing the next call differently.
 * `--body-file` is not read from disk, since this is a pure function of the argv; the writers that pass a file check its body
 * themselves before building the argv.
 * @param commandArguments the argv of a `gh` call
 */
export function bodyFromArgv(commandArguments: string[]): string | null {
  for (let argumentIndex = 0; argumentIndex < commandArguments.length; argumentIndex += 1) {
    const body = bodyAt(commandArguments, argumentIndex);
    if (body !== null) return body;
  }
  return null;
}

/**
 * The body at `argumentIndex` of a `gh` argv, or `null`. `gh` takes a body three ways, and all three are read: `--body <text>`,
 * the fused `--body=<text>`, and `gh api -f body=<text>`. The value is fused to its key in the last two, so a flag-name match
 * alone does not find it. `-F` is excluded because it names a file, as `--body-file` does.
 * @param commandArguments the argv of a `gh` call
 * @param argumentIndex the position in `commandArguments` to read the body from
 */
function bodyAt(commandArguments: string[], argumentIndex: number): string | null {
  const argument = commandArguments[argumentIndex];
  if (argument === "--body" && argumentIndex + 1 < commandArguments.length) return commandArguments[argumentIndex + 1];
  if (argument.startsWith("--body=")) return argument.slice("--body=".length);
  if (argument === "-f" && argumentIndex + 1 < commandArguments.length && commandArguments[argumentIndex + 1].startsWith("body=")) {
    return commandArguments[argumentIndex + 1].slice("body=".length);
  }
  return null;
}

/**
 * The one place that decides whether a body may reach GitHub at all. Every writer calls this before its own `gh` call,
 * never a second hand-rolled pattern, because a second copy is always narrower than the first.
 * It checks line by line, so the refusal names a line a filer can find and fix; each line is whitespace-collapsed on its own,
 * so a leak split across double spaces within one line is still found. The LAN exemption stays in this function, not in the
 * declaration, because moving it would change what a refusal decides.
 * `null` means the body is clear to send.
 * @param body the body text to check, which may span several lines
 */
export function leakRefusalReason(body: string): string | null {
  const offenders = offendersIn(body);
  if (offenders.length === 0) return null;
  return refusalNaming(offenders);
}

/** Each leak in `body` with the line it is on, the tracker's exempt addresses left out. */
function offendersIn(body: string): Offender[] {
  return body.split("\n").flatMap((line) => allLeaksIn(line.replaceAll(/\s+/g, " "))
    .filter((leak) => !isExemptLeak(leak))
    .map((leak) => ({ line, leak })));
}

/**
 * Is `leak` one the tracker exempts: a private LAN address inside the tracker's own `/24`.
 * @param leak the leak a pattern found
 */
function isExemptLeak(leak: LeakFound): boolean {
  return leak.name === "private LAN IPv4 address" && isTrackerExemptAddress(leak.value);
}

function refusalNaming(offenders: readonly Offender[]): string {
  const named = offenders
    .map(({ line, leak }) => `  ${leak.name}: "${leak.value}"\n    in: ${line.trim()}`)
    .join("\n");
  return "REFUSING -- this body carries what looks like a real internal detail, and nothing has checked "
    + `the tracker for one before now (#891):\n${named}\n`
    + "The documentation ranges (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24) and the local VM bridge's "
    + "own /24 (192.168.64.x, CLAUDE.md's documented `capture:check --worker=` command) are allowed and "
    + "never flagged. Replace the real value above and try again.";
}

/**
 * Every match of every pattern in collapsed text, unfiltered by any exemption; the caller applies its own (file, value)
 * allowlist. It is shared so the two leak-guard tests walk different file populations through identical matching,
 * rather than two copies that can drift.
 * @param text the text, already whitespace-collapsed so a match split across a hard-wrapped line is not missed
 */
export function allLeaksIn(text: string): LeakFound[] {
  const found: LeakFound[] = [];
  for (const { name, pattern } of leakPatterns()) {
    const global = new RegExp(pattern.source, "g");
    for (const match of text.matchAll(global)) found.push({ name, value: match[0] });
  }
  return found;
}

/**
 * EVERY pattern this project's prose is held to: the tool's generic two, then the project's own from its declaration.
 * The generic two are the floor every project gets, true of any public repository. The project's own come from its
 * declaration, so a project that is not a11ign is not held to a11ign's paths. The union of the two lists equals the
 * product's set, which a test asserts by name and by source.
 */
export function leakPatterns(): LeakPattern[] {
  const own = homeProjectDeclaration().leakPatterns.map(({ name, pattern }) => ({ name, pattern: new RegExp(pattern) }));
  return [...GENERIC_LEAK_PATTERNS, ...own];
}

/**
 * Is `value` inside the tracker's one exempt `/24`? A literal prefix is enough: the exemption is exactly one `/24` on a
 * `192.168.` pair the pattern already requires, so only the third octet is left to check.
 * @param value the address the pattern matched in the body
 */
function isTrackerExemptAddress(value: string): boolean {
  return value.startsWith(TRACKER_EXEMPT_IPV4_PREFIX);
}
