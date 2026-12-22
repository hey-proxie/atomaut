/**
 * Split out of `src/worker-state.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BLOCKED_TOLD_FILE, ClaimContext, DECLARED_STATES, Declaration, DeclarationReading, DeclaredState, DoneWhenReading, PrFact, PrRef, ROW_SHAPE, Refusal, WORKER_STATE_DIR, blockedInstruction, blockedReading, blockedToTell, closingComment, declarationPath, declaredOutput, failureLine, isDeclaration, isLimitMenu, isWorkerSession, lastDeliveredTo, nothingDoneReading, paneOf, parseMet, readDeclarations, refusedOutcome, splitArgs, tellBlocked, writeDeclaration. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { DEFAULT_ANSWERER } from "./decided-by.ts";
import { herdrAgentName, herdrRun } from "./herdr-agents.ts";

/** The four states, and nothing else: a fifth is a change to this table AND to the gate's excuse rules, so it is one table. */
export const DECLARED_STATES = Object.freeze(["waiting-ci", "waiting-review", "done", "blocked"] as const);

export type DeclaredState = (typeof DECLARED_STATES)[number];

/** A pull request as a person types it: `123`, `#123` or `agent-org#123` (another tracked repository's, `repoKey`). */
export type PrRef = { number: number; repoKey?: string };

/**
 * One declaration: who, what, about which pull request or row, and when. `at` is epoch milliseconds, the CLI's own clock. `on` is the row the
 * declared row waits on through a native `blockedBy` edge (`blocked <row> --on <n>`): no answer is owed, so it carries no `to` and no label.
 * `onKey` and `rowKey` are the spellings as typed, and are resolved away into `onRepo` and `repo` before anything is written.
 */
export type Declaration = { session: string; state: DeclaredState; at: number; pr?: PrRef; row?: number; reason?: string; to?: string; rowKey?: string; repo?: string; on?: number; onKey?: string; onRepo?: string; met?: DoneWhenReading[] };

/**
 * One Done-when item read as met: `item` is its 1-based number in the row's Done-when section, and `comment` is the URL of the comment that holds the
 * reading (the claimant's VERIFIED note, or whatever it wrote that shows the item). `done <row> --met=<n>:<comment>,...` declares these.
 */
export type DoneWhenReading = { item: number; comment: string };

/** A refusal is NAMED, so the worker (and the test) can tell "no pull request" from "no reason" from "no such state". */
export type Refusal = { refused: "no-state" | "unknown-state" | "missing-pr" | "bad-pr" | "missing-row" | "bad-row" | "missing-reason" | "unexpected-argument" | "no-session" | "owed-to-self" | "unknown-tracker" | "no-such-row" | "ambiguous-row" | "row-closed" | "unreadable-row" | "bad-on" | "on-closed" | "on-self" | "missing-met" | "bad-met" | "unknown-comment" | "no-claim" | "unmet-done-when"; why: string };

/** The directory, under the host's state directory, holding one `<session>.json` per worker. One file per session, so two workers never race a write. */
export const WORKER_STATE_DIR = "worker-state";

/** The host state entry remembering which `blocked` sessions were already told, so one stall is one instruction. */
export const BLOCKED_TOLD_FILE = "blocked-told.json";

/** A row: `460`, `#460`, or the tracker spelled in front, by its key or its `owner/name`: `agent-org#460`, `a11ign/agent-org#460`. */
export const ROW_SHAPE = /^(?:([A-Za-z0-9._/-]+)?#)?(\d+)$/;

/**
 * Every declaration on disk, by session. `{}` for a directory that does not exist yet (no worker has declared: a fact), and `null` for one that is
 * there and cannot be read -- ABSENCE IS NOT PROOF, so the gate treats `null` as "could not ask" and leaves its older rules in force rather than
 * calling every worker undeclared. A single corrupt file is skipped by name in `unreadable`, never the whole directory.
 */
export function readDeclarations(dir: string): { byClaimant: Map<string, Declaration>; unreadable: string[] } | null {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err: any) {
    return err?.code === "ENOENT" ? { byClaimant: new Map(), unreadable: [] } : null;
  }
  const byClaimant = new Map<string, Declaration>();
  const unreadable: string[] = [];
  names.filter((n) => n.endsWith(".json")).forEach((name) => {
    const session = name.slice(0, -".json".length);
    try {
      const parsed = JSON.parse(readFileSync(`${dir}/${name}`, "utf8"));
      if (isDeclaration(parsed, session)) byClaimant.set(session, parsed);
      else unreadable.push(name);
    } catch {
      unreadable.push(name);
    }
  });
  return { byClaimant, unreadable };
}

function isDeclaration(value: unknown, session: string): value is Declaration {
  const declaration = value as Declaration | null;
  return typeof declaration === "object" && declaration !== null && declaration.session === session && (DECLARED_STATES as readonly string[]).includes(declaration.state) && Number.isFinite(declaration.at);
}

/**
 * WHEN THE SESSION'S LAST TURN BEGAN, as far as the wake ledger can say: the newest line that delivered something TO it. The row words freshness as
 * "newer than the worker's last turn end", and a turn ends with its declaration, so the declaration is always a little OLDER than the end it
 * belongs to; the boundary that can be read is the START of the turn, because a prompt delivered to the session is what starts one and nothing
 * else does (nobody is at the terminal). A declaration older than the newest delivery belongs to an earlier turn, which ended before that prompt.
 *
 * A line is `<epochMs>\t<causeKey>[\t<recipient>...]`; a delivery to `session` names it in the recipient field or leads the key with `<session>/`
 * (`nudgeKey`'s and every per-session cause's spelling). The RESET / ESCALATED / VOIDED markers are not deliveries. `null` when none was ever recorded.
 * @param raw the ledger's text @param {string} session @returns {number | null}
 */
export function lastDeliveredTo(raw: string, session: string): number | null {
  let latest: number | null = null;
  for (const line of raw.split("\n")) {
    const fields = line.trim().split("\t");
    const at = Number(fields[0]);
    if (!Number.isFinite(at) || fields.length < 2) continue;
    if (fields[1] === "RESET" || fields[1] === "ESCALATED" || fields[1] === "VOIDED") continue;
    if (fields[1].startsWith(`${session}/`) || fields[2] === session) latest = latest === null ? at : Math.max(latest, at);
  }
  return latest;
}

/** The facts about one pull request the excuse rules read; `IdlePr` carries them, and `checksPending` is the gate's. */
export type PrFact = { number?: number; repoKey?: string; reviewDecision?: string | null; checksPending?: boolean };

/**
 * What the gate knows about the claim a declaration is read against. `ownPrs` are the claim's OPEN pull requests; `mergedPr` is one merged since
 * the claim; `answersOwed` are the sessions an `answer:` label on the row names OTHER than the holder (`answer:<holder>` is the row waiting on the
 * holder, never the holder's wait); `turnStartedAt` is {@link lastDeliveredTo} or `null`.
 */
export type ClaimContext = { row: number; claimedAt: number; turnStartedAt: number | null; ownPrs: PrFact[]; mergedPr: { number: number } | null; answersOwed: string[]; rowClosed?: boolean; repo?: string; /** The claim is `Claimed-nothing:` (no pull request): a `done` closes on a reading. */ nothing?: boolean; /** The row's Done-when item texts, in order: item N is `doneWhen[N - 1]`. */ doneWhen?: string[] };

/**
 * `none`: nothing declared. `stale`: declared, but before this turn began, so it describes an earlier turn. `excused`: fresh, and what it names
 * still holds. `lapsed`: fresh, and what it names no longer holds (the pull request merged or closed, the checks finished, the label came off):
 * the worker said something that was true and no longer is, which is a stall like the others and is told which.
 */
export type DeclarationReading =
  | { kind: "none" }
  | { kind: "stale"; state: DeclaredState; at: number; turnStartedAt: number }
  | { kind: "excused"; state: DeclaredState; why: string }
  | { kind: "lapsed"; state: DeclaredState; why: string };

export function nothingDoneReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  // A `Claimed-nothing:` claim has no pull request to merge, so its `done` is a READING: each Done-when item named, and the comment holding it.
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state: declaration.state, why });
  const met = declaration.met;
  if (met === undefined) return lapsed("the claim names no pull request, and the declaration reads no Done-when item as met (`done <row> --met=<n>:<comment>`)");
  if (declaration.row !== undefined && declaration.row !== ctx.row) return lapsed(`it names #${declaration.row}, and the row you hold is #${ctx.row}`);
  const items = ctx.doneWhen ?? [];
  if (items.length === 0) return lapsed(`#${ctx.row} has no Done-when items for the reading to cover`);
  const unmet = items.map((text, i) => ({ item: i + 1, text })).filter(({ item }) => !met.some((one) => one.item === item));
  if (unmet.length > 0) return lapsed(`the reading does not cover ${unmet.map(({ item, text }) => `Done-when ${item} (${text})`).join(", ")}`);
  return { kind: "excused", state: declaration.state, why: "the reading is recorded and the row is closed" };
}

export function blockedReading(declaration: Declaration, ctx: ClaimContext): DeclarationReading {
  const state = declaration.state;
  const excused = (why: string): DeclarationReading => ({ kind: "excused", state, why });
  const lapsed = (why: string): DeclarationReading => ({ kind: "lapsed", state, why });
  if (declaration.row !== ctx.row) return lapsed(`it names #${declaration.row}, and the row you hold is #${ctx.row}`);
  if (declaration.repo !== undefined && ctx.repo !== undefined && declaration.repo !== ctx.repo) return lapsed(`it names #${declaration.row} of ${declaration.repo}, and the row you hold is #${ctx.row} of ${ctx.repo}`);
  const owed = declaration.to ?? DEFAULT_ANSWERER;
  if (!ctx.answersOwed.includes(owed)) return lapsed(`#${ctx.row} no longer carries the answer label of ${owed}, the session it was declared blocked on${ctx.answersOwed.length > 0 ? ` (it carries ${ctx.answersOwed.join(", ")}'s, which is another wait)` : ""}`);
  return excused(`#${ctx.row} is waiting on an answer from ${owed}`);
}

/**
 * THE TICK'S SIDE OF IT: read who was told, send to who was not, remember exactly those that were sent. `send` throws for a pane herdr would not
 * take it from; that session is left OUT of the memory so the next tick tries again, and is named on `report` so it is not silent. A memory that
 * cannot be read is "told nobody" (a repeat instruction is a nuisance; a lost one is the stall this exists to end). Returns the sessions sent to,
 * and the `blocked` labels NOT told (not a worker, or a failed send), which the tick still reports as it always did.
 */
export function tellBlocked({ roster: listing, path, send, report = () => {}, onLimitMenu = (label) => isLimitMenu(paneOf(label)) }: { roster: { label: string; status: string }[]; path: string; send: (label: string, text: string) => void; report?: (line: string) => void; onLimitMenu?: (label: string) => boolean }): { sent: string[]; untold: string[] } {
  // agent-org#1412: A SEAT ON THE LIMIT MENU IS NOT A QUESTION. It waits on a choice the declare-or-decide text cannot answer, so it is neither told nor
  // reported as untold: it is left to the tick that frees it (`freeLimitMenuSeats`, in wake.ts).
  const roster = listing.filter((a) => !(a.status === "blocked" && onLimitMenu(a.label)));
  let before: string[] = [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    before = Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    before = [];
  }
  const { send: due, told } = blockedToTell(roster, before);
  const sent: string[] = [];
  for (const label of due) {
    try {
      send(label, blockedInstruction(label));
      sent.push(label);
    } catch (err: any) {
      report(`BLOCKED ${label}: the declare-or-decide instruction could not be sent (${String(err?.message ?? err).split("\n")[0]}); it is tried again next tick.`);
    }
  }
  const after = [...told, ...sent];
  if (JSON.stringify([...after].sort()) !== JSON.stringify([...before].sort())) {
    mkdirSync(path.slice(0, Math.max(0, path.lastIndexOf("/"))) || ".", { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(after)}\n`);
    renameSync(`${path}.tmp`, path);
  }
  const blocked = roster.filter((a) => a.status === "blocked").map((a) => a.label);
  return { sent, untold: blocked.filter((label) => !after.includes(label)) };
}

/** The recent screen of a seat, or `null` when herdr cannot give it. */
function paneOf(label: string): string | null {
  try {
    return herdrRun(["--session", "org", "agent", "read", herdrAgentName(label), "--source", "recent", "--lines", "40"]);
  } catch {
    return null;
  }
}

/**
 * agent-org#1412: THE LIMIT MENU, the screen Claude Code draws in place of a prompt when the allowance is spent. Its two options, as the row quotes them:
 * `1. Stop and wait for limit to reset` and `3. Switch to usage credits`. Both must be on the screen, so a session that merely quotes one of them is not on it.
 * A pane that could not be read shows no menu.
 * @param pane @returns {boolean}
 */
export function isLimitMenu(pane: string | null): boolean {
  return pane !== null && /stop and wait for limit to reset/i.test(pane) && /switch to usage credits/i.test(pane);
}

/**
 * ONE INSTRUCTION PER STALL, DECIDED FROM THE LISTING AND THE MEMORY. `told` is the sessions already told and still `blocked`; a session that is
 * no longer blocked drops out of it, so the same session blocking again LATER is a new stall and is told again, while two ticks of the same stall
 * send one. A failed send (the caller reports it) is simply not recorded, so the next tick retries.
 * @param roster @param {string[]} told @returns {{ send: string[], told: string[] }}
 */
export function blockedToTell(roster: { label: string; status: string }[], told: string[]): { send: string[]; told: string[] } {
  const blocked = roster.filter((a) => a.status === "blocked" && isWorkerSession(a.label)).map((a) => a.label);
  return { send: blocked.filter((label) => !told.includes(label)), told: told.filter((label) => blocked.includes(label)) };
}

/**
 * WHO IS TOLD. A `blocked` pane is a session asking a person (a menu, a permission prompt, a question) in an org where nobody reads it. Only a worker
 * is told to declare `blocked <row> <reason>`: that instruction is meaningless to a reviewer or a standing seat, which keep the report line alone.
 */
export const isWorkerSession = (label: string): boolean => /^worker-/.test(label);

/**
 * THE INSTRUCTION, ONE PER STALL (#460, item 4). Before this the tick printed `BLOCKED worker-4202 -- stopped on a question` every two minutes
 * (seven lines in the first fourteen minutes of 2026-10-09) and nothing else, because `WAKEABLE` excludes `blocked`. Now the session is told the
 * two things that end the stall: declare it as a field the gate reads, or decide and record why. Typed into a pane that is asking a question, so
 * it opens with what to do about the question rather than about the instruction.
 * @param label @returns {string}
 */
export function blockedInstruction(label: string): string {
  return `${label}: YOU ARE STOPPED ON A QUESTION NOBODY IS GOING TO ANSWER (nobody reads this terminal).\n`
    + "DECIDE IT YOURSELF and record why on the row, then continue; or, if the answer is not yours to give, DECLARE IT AS A FIELD, once: "
    + "`atomaut worker:state blocked <row> <reason>` (it labels the row for the first reader, `" + DEFAULT_ANSWERER + "`, and posts your reason, and the gate stops "
    + "reading you as stalled while the label stands). Do not leave the question on this screen: it is read by no one.";
}

export function refusedOutcome(refused: Refusal): number {
  process.stderr.write(`REFUSED ${refused.refused}: ${refused.why}\n`);
  return refused.refused === "unreadable-row" ? 2 : 1;
}

export function failureLine(err: any): string {
  return String(err?.stderr ?? err?.message ?? err).split("\n")[0];
}

export function declaredOutput({ declaration, written, lines, path }: { declaration: Declaration; written: Declaration; lines: string[]; path: string; }): string {
  return `${[`DECLARED ${declaration.session}: ${declaration.state}${declaration.pr ? ` #${declaration.pr.number}` : ""}${written.row ? ` ${written.repo === undefined ? "" : written.repo}#${written.row}` : ""}`,
    ...lines, `wrote ${path}`].join("\n")}\n`;
}

/** `--name=value` or `--name value` out of the flags, and the positionals left over. The command takes four flags (`--session`, `--to`, `--on`, `--met`) and no others. */
export function splitArgs(argv: string[]): { words: string[]; flags: Record<string, string>; unknown: string[] } {
  const words: string[] = [];
  const flags: Record<string, string> = {};
  const unknown: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const named = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (named === null) {
      words.push(arg);
      continue;
    }
    const isUnknownKey = named[1] !== "session" && named[1] !== "to" && named[1] !== "on" && named[1] !== "met";
    if (isUnknownKey) {
      unknown.push(arg);
      continue;
    }
    if (named[2] !== undefined) flags[named[1]] = named[2];
    else if (index + 1 < argv.length) flags[named[1]] = argv[++index];
    else unknown.push(arg);
  }
  return { words, flags, unknown };
}

/**
 * The closing comment: every Done-when item, and the comment that holds its reading, so the close is the claimant's own reading and anyone can check it.
 * @param session @param {string[]} items the Done-when texts, in order @param {DoneWhenReading[]} met
 */
export function closingComment(session: string, items: string[], met: DoneWhenReading[]): string {
  const lines = items.map((text, index) => {
    const read = met.find((one) => one.item === index + 1);
    return `${index + 1}. ${text} — read as met in ${read?.comment ?? "(no reading)"}`;
  });
  return [`Closed by \`${session}\`: its claim names no pull request (\`Claimed-nothing:\`), and every Done-when item is read as met:`, ...lines].join("\n");
}

/** Atomic (a temp file and a rename): the gate reads this while a worker writes it, and a half-written file must read as the previous one. */
export function writeDeclaration(dir: string, declaration: Declaration): string {
  mkdirSync(dir, { recursive: true });
  const path = declarationPath(dir, declaration.session);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(declaration)}\n`);
  renameSync(`${path}.tmp`, path);
  return path;
}

/** @param dir the worker-state directory @param {string} session */
export const declarationPath = (dir: string, session: string): string => `${dir}/${session}.json`;

/**
 * PURE. `--met=1:<comment>,2:<comment>`, each item once, the comment as its id or URL (a URL's own colons stay in the comment: the item is the digits before the first).
 * @param raw @returns {{ met: DoneWhenReading[] } | { refused: Refusal }}
 */
export function parseMet(raw: string): { met: DoneWhenReading[] } | { refused: Refusal } {
  const met: DoneWhenReading[] = [];
  for (const one of raw.split(",")) {
    const pair = /^(\d+):(.+)$/.exec(one.trim());
    const item = Number(pair?.[1]);
    if (pair === null || !Number.isInteger(item) || item <= 0) {
      return { refused: { refused: "bad-met", why: `\`--met=${raw}\` is not a list of \`<item>:<comment>\` pairs, such as \`--met=1:https://github.com/<repo>/issues/460#issuecomment-1\`` } };
    }
    if (met.some((read) => read.item === item)) return { refused: { refused: "bad-met", why: `Done-when ${item} is read more than once in \`--met=${raw}\`: one comment holds each reading` } };
    met.push({ item, comment: pair[2].trim() });
  }
  return { met };
}
