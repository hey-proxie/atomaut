// @ts-check
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyCall, BlockingLedger, BlockingSite, Install, LedgerDependencies, LedgerParts, Restore, SiteAccount, SpawnCount, StackFrame, SyncSpawn, TimedCall } from "./blocking-ledger.types.ts";

const HERE = fileURLToPath(import.meta.url);
const CHECKOUT = join(dirname(HERE), "..", "..", "..");
/**
 * A synchronous call that holds the loop this long, in ms, is a hold: logged as it returns, and counted in `syncHolds` on `/api/health` (`health-figures.ts` re-exports it). ONE CONSTANT FOR BOTH: the journal once hid
 * every hold between 100 and 250 ms that the figure counted, so four fixes were each a guess at the next biggest line (A11-282).
 */
export const HOLD_MS = 100;
/** The modules that only pass a spawn on: a frame in one of them is not the call site. Paths from the checkout's root. */
const SEAMS: ReadonlySet<string> = new Set(["src/plugins/real-seams.ts", "plugins/github/gh.ts", "plugins/github/calls/call-counter.ts", "src/agents/herdr-agents.ts", "src/ticket-mode/pool/pool-herdr.ts"]);
const SYNC_SPAWNS: readonly SyncSpawn[] = ["spawnSync", "execFileSync", "execSync"];
/**
 * The frames of the seams and the wrappers come first, so the default ten could stop before the code that asked.
 */
const ownStack = (): string => {
  const restore = raiseStackLimit();
  try {
    return new Error("call site").stack ?? "";
  } finally {
    restore();
  }
};

function raiseStackLimit(): Restore {
  const { stackTraceLimit } = Error;
  // eslint-disable-next-line unicorn/no-nonstandard-builtin-properties -- V8 reads the stack depth from this property; no standard API sets it
  Error.stackTraceLimit = 30;
  return () => {
    // eslint-disable-next-line unicorn/no-nonstandard-builtin-properties -- V8 reads the stack depth from this property; no standard API sets it
    Error.stackTraceLimit = stackTraceLimit;
  };
}

const round = (ms: number): number => Math.round(ms * 10) / 10;

/**
 * A ledger of this process's synchronous spawns. `install` it once at start; `worst` reads it.
 * The spawns are timed where Node makes them, not where they are written: `install` replaces the three spawns on `node:child_process`, so the named imports go through the wrappers too.
 * A wrapper calls the original with the same arguments and answers, or throws, what it did; a call the ledger cannot count counts as nothing and never stands in for the spawn's own answer.
 * @param deps the clock, the slow-call output, the command name, the stack reader and the call listener
 * @param deps.now the clock the calls are timed by, in ms
 * @param deps.err where a slow call is said
 * @param deps.name the name the slow-call line starts with: the command, such as `ticket:serve`
 * @param deps.stack the stack the call site is read from: this call's own unless a test gives one
 * @param deps.onCall told of every call as it is counted: the request thread counts the ones made after it listens (A11-282)
 */
export function createBlockingLedger({ now = () => performance.now(), err: error = (line) => process.stderr.write(line), name = "atomaut", stack = ownStack, onCall }: LedgerDependencies = {}): BlockingLedger {
  const ledger: LedgerParts = { now, err: error, name, stack, onCall, sites: new Map() };
  const wrap = <F extends AnyCall>(kind: SyncSpawn, original: F): F => wrapSpawn(ledger, kind, original);
  return { wrap, install: spawnInstaller(ledger), worst: (count) => worstSites(ledger.sites, count) };
}

function spawnInstaller(ledger: LedgerParts): Install {
  let uninstall: Restore | null = null;
  return function install(): Restore {
    if (uninstall !== null) return uninstall;
    const restoreSpawns = patchSpawns(ledger);
    uninstall = () => {
      restoreSpawns();
      uninstall = null;
    };
    return uninstall;
  };
}

function patchSpawns(ledger: LedgerParts): Restore {
  const originals = Object.fromEntries(SYNC_SPAWNS.map((kind) => [kind, childProcess[kind]])) as Pick<typeof childProcess, SyncSpawn>;
  const target = childProcess as Record<SyncSpawn, unknown>;
  for (const kind of SYNC_SPAWNS) target[kind] = wrapSpawn(ledger, kind, originals[kind]);
  syncBuiltinESMExports();
  return () => restoreSpawns(originals);
}

function restoreSpawns(originals: Pick<typeof childProcess, SyncSpawn>): void {
  const target = childProcess as Record<SyncSpawn, unknown>;
  for (const kind of SYNC_SPAWNS) target[kind] = originals[kind];
  syncBuiltinESMExports();
}

function wrapSpawn<F extends AnyCall>(ledger: LedgerParts, kind: SyncSpawn, original: F): F {
  const { now } = ledger;
  return function timed(this: unknown, ...arguments_: Parameters<F>): ReturnType<F> {
    const started = now();
    try {
      return original.apply(this, arguments_) as ReturnType<F>;
    } finally {
      countSpawn(ledger, { kind, first: arguments_[0], ms: now() - started });
    }
  } as F;
}

function countSpawn(ledger: LedgerParts, { kind, first, ms }: SpawnCount): void {
  const { stack } = ledger;
  try {
    recordCall(ledger, { site: callSiteOf(stack()), program: programOf(kind, first), ms });
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Measuring is never worth changing what the spawn answered.
  }
}

function recordCall(ledger: LedgerParts, { site, program, ms }: TimedCall): void {
  const { sites, err, name, onCall } = ledger;
  const key = `${site} ${program}`;
  const account = sites.get(key) ?? { site, program, count: 0, totalMs: 0, maxMs: 0 };
  account.count += 1;
  account.totalMs += ms;
  account.maxMs = Math.max(account.maxMs, ms);
  sites.set(key, account);
  if (ms >= HOLD_MS) err(`${name}: a synchronous ${program} held the loop ${Math.round(ms)} ms, at ${site}\n`);
  onCall?.({ site, program, ms });
}

function worstSites(sites: Map<string, SiteAccount>, count: number): readonly BlockingSite[] {
  return sites.values().toArray()
    .toSorted((a, b) => b.totalMs - a.totalMs)
    .slice(0, count)
    .map((account) => ({ ...account, totalMs: round(account.totalMs), maxMs: round(account.maxMs) }));
}

/**
 * The call site a stack names: the first frame outside Node, this file and the seams, as `path:line` from `root`, or `unknown`. PURE.
 * @param stack the stack trace text, its first line being the error's message
 * @param root the folder the frame paths are made relative to, the checkout's root by default
 * @param own this file's own path, whose frames are skipped
 */
export function callSiteOf(stack: string, root: string = CHECKOUT, own: string = HERE): string {
  for (const line of stack.split("\n").slice(1)) {
    const site = siteOfFrame(line, root, own);
    if (site !== null) return site;
  }
  return "unknown";
}

function siteOfFrame(line: string, root: string, own: string): string | null {
  const frame = frameOf(line);
  if (frame === null || frame.file.startsWith("node:") || frame.file === own) return null;
  const path = frame.file.startsWith("/") ? relative(root, frame.file) : frame.file;
  if (SEAMS.has(path)) return null;
  return `${path}:${frame.line}`;
}

/**
 * A stack frame's file and line, as `at fn (file:line:col)` or `at file:line:col` write it, or null when it names none. PURE.
 * @param line one line of a stack trace
 */
function frameOf(line: string): StackFrame | null {
  const match = /\(?((?:file:\/\/)?[^\s()]+):(\d+):\d+\)?\s*$/.exec(line.trim());
  if (match === null || !line.trim().startsWith("at ")) return null;
  const file = match[1].startsWith("file://") ? fileURLToPath(match[1]) : match[1];
  return { file, line: match[2] };
}

/**
 * The program a synchronous spawn ran: the file's own name, or a command line's first word for `execSync`, and `node` for this Node. PURE.
 * @param kind which of the three synchronous spawns ran
 * @param first the spawn's first argument: the file, or the command line for `execSync`
 */
export function programOf(kind: SyncSpawn, first: unknown): string {
  const text = typeof first === "string" ? first : String(first);
  const file = kind === "execSync" ? (text.trim().split(/\s+/, 1)[0] ?? "") : text;
  return file === process.execPath ? "node" : basename(file);
}
