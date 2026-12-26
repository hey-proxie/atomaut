/** One `git` call found in a tool source: the file it is in, the line it starts on, and its text as written. */
export interface CallSite { file: string; line: number; call: string }

/** A string literal being scanned: the text, the index read so far, and the quote the literal opened with. */
export type StringScan = { text: string; cursor: number; quote: string };

/** The state of a bracket scan: the index being read, the depth of open brackets, and the index past the closing bracket once it has closed. */
export interface BalanceScan { cursor: number; depth: number; closedAt: number | null }

/** A bracket pair to skip in `text`: the index of its opening bracket, and the two bracket characters. */
export type BalanceRequest = { text: string; at: number; open: string; close: string };

/** One step of a bracket scan over `text`: the scan so far, and the two bracket characters it counts. */
export type BalanceStep = { text: string; scan: BalanceScan; open: string; close: string };

/**
 * `session`: a CLI, hook or test library an author runs from THEIR OWN worktree of the project, so the working directory IS the checkout
 * it means, and nothing the tick runs reaches it. `param`: the checkout arrives some other way than this call's text (a seam, a `dir`
 * argument, the spawner's `cwd`, a `--file` or a temp path), so the call reads no repository of its own choosing. `filed`: it reads the
 * PROJECT, the tick can reach it, and it names no checkout: a DEFECT, held here only until its own row lands, and removed with it.
 */
export type CallKind = "session" | "param" | "filed";

/**
 * One entry per class of UNNAMED call in a file: the file, a fragment of the call's text that picks it out, its kind and why. An entry
 * claims every unnamed call in that file whose text carries the fragment, so a file given a whole-file fragment (`"git"`) also claims
 * the next `git` call added to it: the reason is about the FILE's purpose, and a new call of another purpose needs its own file or entry.
 */
export interface UnnamedCallReason { file: string; call: string; kind: CallKind; reason: string }
