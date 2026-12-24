/**
 * Parses the command's words, flags and reading into a declaration or a named refusal. Pure: nothing is read from disk or from the code host.
 */
import { DECLARED_STATES, type DeclaredState, type Declaration, type DoneWhenReading, type PrRef, type Refusal } from "./declaration-shapes.ts";
import { DEFAULT_ANSWERER } from "../decisions/decided-by.ts";

const SESSION_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;
const PR_SHAPE = /^(?:([a-z][a-z0-9-]*))?#?(\d+)$/;
/** A row: `460`, `#460`, or the tracker spelled in front, by its key or its `owner/name`: `agent-org#460`, `a11ign/agent-org#460`. */
const ROW_SHAPE = /^(?:([A-Za-z0-9._/-]+)?#)?(\d+)$/;

export const USAGE = "usage: atomaut worker:state waiting-ci <pr> | waiting-review <pr> | done | done <row> --met=<item>:<comment>,... | blocked <row> <reason...> [--on=<row it waits on>] [--session=<you>] [--to=<session that owes the answer>]";

/**
 * `--name=value` or `--name value` out of the flags, and the positionals left over. The command takes four flags (`--session`, `--to`, `--on`, `--met`) and no others.
 * @param argv the arguments after the command name
 */
export function splitArgs(argv: string[]): { words: string[]; flags: Record<string, string>; unknown: string[] } {
  const out: SplitOut = { words: [], flags: {}, unknown: [] };
  for (let index = 0; index < argv.length; index++) {
    index = takeArg(argv, index, out);
  }
  return out;
}

type SplitOut = { words: string[]; flags: Record<string, string>; unknown: string[] };

function takeArg(argv: string[], index: number, out: SplitOut): number {
  const named = /^--([a-z-]+)(?:=(.*))?$/.exec(argv[index]);
  if (named === null) {
    out.words.push(argv[index]);
    return index;
  }
  if (!isFlagName(named[1])) {
    out.unknown.push(argv[index]);
    return index;
  }
  return takeFlag({ argv, index, named, out });
}

function isFlagName(name: string): boolean {
  return name === "session" || name === "to" || name === "on" || name === "met";
}

function takeFlag({ argv, index, named, out }: { argv: string[]; index: number; named: RegExpExecArray; out: SplitOut }): number {
  if (named[2] !== undefined) {
    Object.assign(out.flags, { [named[1]]: named[2] });
    return index;
  }
  if (index + 1 < argv.length) {
    Object.assign(out.flags, { [named[1]]: argv[index + 1] });
    return index + 1;
  }
  out.unknown.push(argv[index]);
  return index;
}

/**
 * PURE. The command line (flags already removed) to a declaration, or the NAMED refusal. Nothing is written for a refusal, and `done` takes no
 * argument: a `done` with a pull request on it is refused rather than half-read, so a typo cannot declare something other than what was meant.
 * `--on` is `blocked` only, and it owes no answer, so it cannot come with `--to`: a declaration that names both would say two things about one wait.
 * @param words the positionals after the command name
 * @param ctx the session, the clock and the flag values
 * @param ctx.session the session the declaration is for, or null when none is known
 * @param ctx.now the epoch milliseconds the declaration is stamped with
 * @param ctx.to the session that owes the answer, from `--to`
 * @param ctx.on the row it waits on, from `--on`
 * @param ctx.met the reading of a `done`, from `--met`
 */
export function parseDeclaration(words: string[], { session, now, to = null, on = null, met = null }: { session: string | null; now: number; to?: string | null; on?: string | null; met?: string | null }): { declaration: Declaration } | { refused: Refusal; } {
  if (words.length === 0) return parseRefusal("no-state", `no state given: say one of ${DECLARED_STATES.join(", ")}`);
  if (session === null || !SESSION_NAME_SHAPE.test(session)) return parseRefusal("no-session", "no session: pass --session=<you>, or run from a herdr workspace the listing names");
  const [state, ...rest] = words;
  if (!(DECLARED_STATES as readonly string[]).includes(state)) return parseRefusal("unknown-state", `\`${state}\` is not a state: it is one of ${DECLARED_STATES.join(", ")}`);
  const base = { session, state: state as DeclaredState, at: now };
  if (on !== null && state !== "blocked") return parseRefusal("unexpected-argument", `--on is for \`blocked\`, and \`${state}\` names no row it waits on`);
  if (met !== null && state !== "done") return parseRefusal("unexpected-argument", `--met is for \`done\`, and \`${state}\` reads no Done-when item`);
  if (state === "done") return doneDeclarationOf({ base, rest, met });
  if (state === "waiting-ci" || state === "waiting-review") return waitingDeclarationOf({ base, rest });
  return blockedDeclarationOf({ base, rest, to, on, session });
}

function doneDeclarationOf({ base, rest, met }: { base: { session: string; state: DeclaredState; at: number; }; rest: string[]; met: string | null; }): { declaration: Declaration; } | { refused: Refusal; } {
  if (met === null) return doneWithoutReading({ base, rest });
  if (rest.length === 0) return parseRefusal("missing-row", "`done --met` names the row it closes: `done <row> --met=<n>:<comment>`");
  if (rest.length > 1) return parseRefusal("unexpected-argument", `\`done <row>\` takes one row, and got \`${rest.join(" ")}\``);
  const row = ROW_SHAPE.exec(rest[0]);
  if (row === null || Number(row[2]) <= 0) return parseRefusal("bad-row", `\`${rest[0]}\` is not a row (\`460\`, \`#460\` or \`<tracker key>#460\`)`);
  const reads = parseMet(met);
  if ("refused" in reads) return { refused: { refused: reads.refused.refused, why: `${reads.refused.why}\n${USAGE}` } };
  return { declaration: { ...base, row: Number(row[2]), ...(row[1] === undefined ? {} : { rowKey: row[1] }), met: reads.met } };
}

function doneWithoutReading({ base, rest }: { base: { session: string; state: DeclaredState; at: number; }; rest: string[]; }): { declaration: Declaration; } | { refused: Refusal; } {
  if (rest.length === 0) return { declaration: base };
  if (rest.length === 1 && ROW_SHAPE.test(rest[0])) return parseRefusal("missing-met", `\`done ${rest[0]}\` closes a row only on a reading: name the Done-when items read as met, \`done ${rest[0]} --met=<n>:<comment>\``);
  return parseRefusal("unexpected-argument", `\`done\` takes nothing, and got \`${rest.join(" ")}\`: a row closed on a reading is \`done <row> --met=<n>:<comment>\``);
}

function waitingDeclarationOf({ base, rest }: { base: { session: string; state: DeclaredState; at: number; }; rest: string[]; }): { declaration: Declaration; } | { refused: Refusal; } {
  if (rest.length === 0) return parseRefusal("missing-pr", `\`${base.state}\` needs the pull request it waits on: \`${base.state} <pr>\``);
  if (rest.length > 1) return parseRefusal("unexpected-argument", `\`${base.state}\` takes one pull request, and got \`${rest.join(" ")}\``);
  const pr = prOf(rest[0]);
  return pr === null ? parseRefusal("bad-pr", `\`${rest[0]}\` is not a pull request number (\`123\`, \`#123\` or \`<repo-key>#123\`)`) : { declaration: { ...base, pr } };
}

function blockedDeclarationOf({ base, rest, to, on, session }: { base: { session: string; state: DeclaredState; at: number; }; rest: string[]; to: string | null; on: string | null; session: string; }): { declaration: Declaration; } | { refused: Refusal; } {
  if (rest.length === 0) return parseRefusal("missing-row", "`blocked` needs the row it is blocked on: `blocked <row> <reason>`");
  const row = ROW_SHAPE.exec(rest[0]);
  if (row === null || Number(row[2]) <= 0) return parseRefusal("bad-row", `\`${rest[0]}\` is not a row (\`460\`, \`#460\` or \`<tracker key>#460\`)`);
  const reason = rest.slice(1).join(" ").trim();
  if (reason === "") return parseRefusal("missing-reason", "`blocked` needs the reason, because it is posted on the row and is the question the answerer reads");
  if (on !== null) return blockedOnDeclaration({ base, row, reason, on, to });
  if (to !== null && !SESSION_NAME_SHAPE.test(to)) return parseRefusal("no-session", `--to=${to} is not a session name`);
  if (to === session) return parseRefusal("owed-to-self", `--to=${to} is you: your own answer label means the row waits on YOU, so it could never excuse a block on someone else`);
  return { declaration: { ...base, row: Number(row[2]), ...(row[1] === undefined ? {} : { rowKey: row[1] }), reason, to: to ?? DEFAULT_ANSWERER } };
}

function blockedOnDeclaration({ base, row, reason, on, to }: { base: { session: string; state: DeclaredState; at: number; }; row: RegExpExecArray; reason: string; on: string; to: string | null; }): { declaration: Declaration; } | { refused: Refusal; } {
  if (to !== null) return parseRefusal("unexpected-argument", `--on and --to cannot both be given: --on owes no answer, so there is no one for --to=${to} to name`);
  const waitsOn = ROW_SHAPE.exec(on);
  if (waitsOn === null || Number(waitsOn[2]) <= 0) return parseRefusal("bad-on", `--on=${on} is not a row (\`7\`, \`#7\` or \`<tracker key>#7\`)`);
  return { declaration: { ...base, row: Number(row[2]), ...(row[1] === undefined ? {} : { rowKey: row[1] }), reason, on: Number(waitsOn[2]), ...(waitsOn[1] === undefined ? {} : { onKey: waitsOn[1] }) } };
}

function parseRefusal(refused: Refusal["refused"], why: string): { refused: Refusal; } {
  return { refused: { refused, why: `${why}\n${USAGE}` } };
}
function prOf(word: string): PrRef | null {
  const match = PR_SHAPE.exec(word);
  const number = Number(match?.[2]);
  if (match === null || !Number.isInteger(number) || number <= 0) return null;
  return match[1] === undefined ? { number } : { number, repoKey: match[1] };
}

/**
 * PURE. `--met=1:<comment>,2:<comment>`, each item once, the comment as its id or URL (a URL's own colons stay in the comment: the item is the digits before the first).
 * @param raw the `--met` value
 * @returns the pairs, or the named refusal
 */
export function parseMet(raw: string): { met: DoneWhenReading[] } | { refused: Refusal } {
  const met: DoneWhenReading[] = [];
  for (const one of raw.split(",")) {
    const failure = addReadingTo(met, one, raw);
    if (failure !== null) return { refused: failure };
  }
  return { met };
}

function addReadingTo(met: DoneWhenReading[], one: string, raw: string): Refusal | null {
  const pair = /^(\d+):(.+)$/.exec(one.trim());
  const item = Number(pair?.[1]);
  if (pair === null || !Number.isInteger(item) || item <= 0) {
    return { refused: "bad-met", why: `\`--met=${raw}\` is not a list of \`<item>:<comment>\` pairs, such as \`--met=1:https://github.com/<repo>/issues/460#issuecomment-1\`` };
  }
  if (met.some((read) => read.item === item)) return { refused: "bad-met", why: `Done-when ${item} is read more than once in \`--met=${raw}\`: one comment holds each reading` };
  met.push({ item, comment: pair[2].trim() });
  return null;
}
