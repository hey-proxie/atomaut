import type { Depth } from "./review-depth.ts";

/** What the diff is, trimmed: `closesPaths` is the Region of each row the PR closes, so a `Closes:` that names a gate-bearing path reads as one. */
export type DepthState = { paths: readonly string[]; added: number; removed: number; title: string; closesPaths?: readonly string[] };

/** How hard the reviewer is told to look, who decided it (code, the provider, or no one), and why. */
export type ReviewDepth = { depth: Depth; by: "code" | "jev" | "none"; reason: string };

/** A pull request by its repository and number, as `readDepthState` names it. */
export type PullRef = { repo: string; number: number };

/** The answers a scripted fake provider gives to the three depth questions. */
export type ScriptedAnswers = { docsOrTestsOnly: string; changesBehaviour: string; deletesCode: string };

/** A request a fake provider was sent, with its body as parsed JSON. */
export type RecordedCall = { body: any };

/** A fake `fetch` that counts how many times it was called. */
export type CountedFetch = { fn: typeof fetch; calls: number };

/** The options of the test dependencies: the fake fetch, the triage block, and whether review depth is switched on. */
export type ReviewDepthTestOptions = { fetch?: typeof fetch; triage?: unknown; enabled?: boolean };
