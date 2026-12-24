/**
 * The copy-drift reading (signal 6): whether each declared copy of a tool file still matches its original, the pairs it is compared by, and the
 * header allowance those pairs are judged against.
 */
import { readdirSync, readFileSync } from "node:fs";
import { attempt } from "../lib/attempt.ts";
import { COPY_COMPARED_IN, isInstalledOriginal, type CopyPair } from "./board-truth-and-access-readings.ts";
import { readOrNull } from "./overdue-readings.ts";
import { COPIES_DIR, COPY_HEADER_CHANGES, COPY_HEADER_END, COPY_HEADER_START, DEFAULT_ROOT, MAX_NAMED, SIGNALS, TOOL_ROOT, clear, type Reading, unknown } from "./thresholds.ts";

type PairVerdict = { verdict: "same" | "drifted" | "unknown"; why: string; };
type JudgedCopy = PairVerdict & { pair: CopyPair; };

/**
 * SIGNAL 6: A DECLARED COPY NO LONGER MATCHES ITS ORIGINAL (#2937). `packages/guards/src/isolation-gate.ts` and
 * `packages/agent-org/src/lib/isolation-gate.ts` were edited identically BY HAND in #2921: a drift waiting to happen unless a question
 * reads it. `pairs` is `null` for a read that could not run; an EMPTY list is stated as unknown too, because a discovery that finds
 * no copy in a tree that holds nineteen has not found a clean tree.
 */
export function copyDriftReading({ pairs }: { pairs: CopyPair[] | null; }): Reading {
  if (pairs === null) return unknown(SIGNALS.COPIES, "the declared copies could not be read");
  if (pairs.length === 0) return unknown(SIGNALS.COPIES, "no declared copy was found, so none was compared");
  const judged = pairs.map((pair) => ({ pair, ...judgePair(pair) }));
  const drifted = judged.filter((j) => j.verdict === "drifted");
  if (drifted.length === 0) return unreadCopiesReading(judged.filter((j) => j.verdict === "unknown"));
  return driftedCopiesReading(drifted);
}

function unreadCopiesReading(unread: JudgedCopy[]): Reading {
  return unread.length === 0 ? clear(SIGNALS.COPIES)
    : unknown(SIGNALS.COPIES, `${unread.length} declared copy(ies) could not be compared: ${unread[0].pair.copy} (${unread[0].why})`);
}

function driftedCopiesReading(drifted: JudgedCopy[]): Reading {
  const named = drifted.slice(0, MAX_NAMED).map(({ pair, why }) => `${pair.copy} against ${pair.original}: ${why}`);
  const more = drifted.length > MAX_NAMED ? `, and ${drifted.length - MAX_NAMED} more` : "";
  return { signal: SIGNALS.COPIES, status: "tripped", firstTrippedAt: null,
    discriminator: `${SIGNALS.COPIES}@${drifted.map(({ pair }) => pair.copy).sort().join(",")}`,
    detail: `${drifted.length} declared cop${drifted.length === 1 ? "y" : "ies"} drifted from the original: ${named.join("; ")}${more}` };
}

/**
 * A copy drifts when more of the ORIGINAL'S lines are changed or gone than its OWN HEADER names, or when a header that names NOTHING
 * sits above a copy with lines the original lacks. THE HEADER'S COUNT IS THE ALLOWANCE, which is what lets the pair list be discovered
 * rather than declared a second time -- and its price is stated here: a one-byte change ON a line the header already names is inside
 * the allowance, and so are the copy's own extra lines once the header names any change, because the header counts the original's
 * lines it changed and ONE of them can become several (`changed-packages.ts`'s `REPO` became four lines under "3 NAMED LINES", #2884). `agent-org-outward-edges.test.ts` applies each sanctioned edit exactly and
 * is the exact check; this is the cheap one that runs on every tick.
 * @param pair one copy, its original's text, and the test that compares it, as `readDeclaredCopies` pairs them
 */
function judgePair(pair: CopyPair): PairVerdict {
  if (pair.originalText === null) return { verdict: "unknown", why: `${pair.original} could not be read` };
  if (isInstalledOriginal(pair.original)) return installedPairVerdict(pair);
  const { body, complete } = withoutCopyHeader(pair.copyText);
  if (!complete) return { verdict: "drifted", why: "the copy has no complete header" };
  if (pair.allowedLines === null) return { verdict: "unknown", why: "its header does not say how many lines it changed" };
  return linesPairVerdict(body, pair.originalText, pair.allowedLines);
}

function installedPairVerdict(pair: CopyPair): PairVerdict {
  if (pair.comparedIn) return { verdict: "same", why: "" };
  return { verdict: "unknown", why: `${pair.original} is installed compiled and no test that is still reading this stem is named by its header, so nothing compares it` };
}

function linesPairVerdict(copyBody: string, originalText: string, allowedLines: number): PairVerdict {
  const copyLines = copyBody.split("\n");
  const originalLines = originalText.split("\n");
  const extra = linesWithoutCounterpart(copyLines, originalLines);
  const missing = linesWithoutCounterpart(originalLines, copyLines);
  const sameCopy = missing <= allowedLines && (extra === 0 || allowedLines > 0);
  if (sameCopy) return { verdict: "same", why: "" };
  return { verdict: "drifted", why: `${extra} line(s) only in the copy, ${missing} only in the original, and its header names ${allowedLines}` };
}

/**
 * @param text the copy's text, header included
 * @returns the text with the copy header block removed, wherever it sits
 */
function withoutCopyHeader(text: string): { body: string; complete: boolean; } {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => COPY_HEADER_START.test(line));
  const end = lines.findIndex((line) => COPY_HEADER_END.test(line));
  if (start === -1 || end < start) return { body: text, complete: false };
  return { body: [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"), complete: true };
}

/**
 * How many lines of `lines` have no counterpart left in `against`, counted as a MULTISET so a moved or duplicated line is not
 * mistaken for an edit and an edit is one line on each side.
 */
function linesWithoutCounterpart(lines: string[], against: string[]): number {
  const left = new Map();
  for (const line of against) left.set(line, (left.get(line) ?? 0) + 1);
  let without = 0;
  for (const line of lines) {
    const available = left.get(line) ?? 0;
    if (available > 0) left.set(line, available - 1);
    else without += 1;
  }
  return without;
}

/**
 * THE DECLARED COPIES OF A CHECKOUT, discovered from the headers: every file in `COPIES_DIR` whose header names its original. `null`
 * when the directory cannot be listed. Each pair's original is read here and is `null` in the pair when it cannot be.
 * `root` is the PROJECT, where each copy's original is read (an original named by package specifier is read from the package installed
 * under it); `toolRoot` is where the copies themselves are. An unlistable directory is `null`, not an empty list.
 * @param given the roots and the file operations, all defaulted
 * @param given.root the project, where each copy's original is read
 * @param given.toolRoot the directory the copies themselves are read from
 * @param given.list lists the copies directory, `readdirSync` by default
 * @param given.read how a file's text is read, from disk by default
 */
export function readDeclaredCopies({ root = DEFAULT_ROOT, toolRoot = TOOL_ROOT, list = (dir) => readdirSync(dir), read = (path) => readFileSync(path, "utf8") }: { root?: string; toolRoot?: string; list?: (dir: string) => string[]; read?: (path: string) => string; } = {}): CopyPair[] | null {
  const names = attempt(() => list(`${toolRoot}/${COPIES_DIR}`).sort());
  if (!names.ok) return null;
  return names.value.flatMap((name) => declaredCopiesNamed(name, { root, toolRoot, read }));
}

/** Where a copy and its original are read from. */
type CopyRoots = { root: string; toolRoot: string; read: (path: string) => string; };

/**
 * The pair for the file `name` of `COPIES_DIR`, read through `roots`, or none when it is not a declared copy.
 * A file that vanished between the list and the read is not a copy.
 * @param name the file's name within `COPIES_DIR`
 * @param roots where the copy and its original are read from
 */
function declaredCopiesNamed(name: string, roots: CopyRoots): CopyPair[] {
  const copy = `${COPIES_DIR}/${name}`;
  const { toolRoot, read } = roots;
  const copyText = attempt(() => read(`${toolRoot}/${copy}`));
  if (!copyText.ok) return [];
  const original = copyText.value.split("\n").map((line) => COPY_HEADER_START.exec(line)?.[1]).find(Boolean);
  return original === undefined ? [] : [copyPairOf({ original, copy, copyText: copyText.value }, roots)];
}

function copyPairOf({ original, copy, copyText }: { original: string; copy: string; copyText: string; }, { root, toolRoot, read }: CopyRoots): CopyPair {
  const changed = COPY_HEADER_CHANGES.exec(copyText);
  const installed = isInstalledOriginal(original);
  return { original, copy, originalText: installed ? readInstalledOriginal(read, root, original) : readOrNull(read, `${root}/${original}`), copyText,
    ...(installed ? { comparedIn: comparerOf({ read, toolRoot, copy, copyText }) } : {}), allowedLines: changed === null ? null : Number(changed[1] ?? (/ONE LINE/.test(changed[0]) ? 1 : 0)) };
}

/**
 * THE TEST A COPY SAYS COMPARES IT, or `null`: the header names it (`COMPARED IN`), the file must be readable in the tool, and it must still
 * name the copy's stem as a key (`"<stem>":`), so a test that stopped probing this copy, or a header naming a file that is gone, is not "compared".
 * @param given the copy, its text, and the tool's tree it is read from
 * @param given.read how a file's text is read
 * @param given.toolRoot the tool's own tree, where the test named in the header is read from
 * @param given.copy the copy's path within the tree
 * @param given.copyText the copy's text, header included
 */
function comparerOf({ read, toolRoot, copy, copyText }: { read: (path: string) => string; toolRoot: string; copy: string; copyText: string; }): string | null {
  const lines = copyText.split("\n");
  const named = lines.slice(0, Math.max(lines.findIndex((line) => COPY_HEADER_END.test(line)), 0)).map((line) => COPY_COMPARED_IN.exec(line)?.[1]).find(Boolean);
  if (named === undefined) return null;
  const stem = copy.split("/").pop()?.replace(/\.[^.]+$/, "");
  const text = readOrNull(read, `${toolRoot}/${named}`);
  return text !== null && text.includes(`"${stem}":`) ? named : null;
}

/**
 * WHERE AN INSTALLED ORIGINAL IS: `<root>/node_modules/<package>/` plus what the package's own `exports` map gives for the subpath, so the
 * module counts as present only where the package says it ships it. `null` for anything that cannot be read, a package that is not
 * installed and a subpath it no longer exports alike.
 * @param read how a file's text is read
 * @param root the project, under which the package is installed
 * @param specifier the original's package specifier, such as `@scope/name/subpath`
 */
function readInstalledOriginal(read: (path: string) => string, root: string, specifier: string): string | null {
  const [scope, name, ...subpath] = specifier.split("/");
  if (name === undefined) return null;
  const dir = `${root}/node_modules/${scope}/${name}`;
  const manifest = readOrNull(read, `${dir}/package.json`);
  if (manifest === null) return null;
  const target = attempt(() => exportTargetOf(manifest, `./${subpath.join("/")}`));
  return target.ok && typeof target.value === "string" ? readOrNull(read, `${dir}/${target.value.replace(/^\.\//, "")}`) : null;
}

/** What the `exports` map of the package.json text `manifest` gives for `subpath`; throws when `manifest` is not JSON. */
function exportTargetOf(manifest: string, subpath: string): unknown {
  const entry = JSON.parse(manifest).exports?.[subpath];
  return typeof entry === "string" ? entry : entry?.default;
}

