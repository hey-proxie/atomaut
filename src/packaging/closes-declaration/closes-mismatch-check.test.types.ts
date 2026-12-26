import type { ClosesSibling, RefusedMismatch } from "../../closes-mismatch-check.types.ts";

/** What the fake gh answers for the PR under test and for its siblings. */
export type GhAnswers = { own: number[]; open: unknown[] | "fail" };

/** The numbers a PR declares, and the ones GitHub resolved for it. */
export type DeclaredAndResolved = { declared: number[]; resolved: number[] };

/** One refusal to check: its name, the report, the PR under test, and its siblings. */
export type KeepsExitOneCase = { name: string; report: RefusedMismatch; underTest: DeclaredAndResolved; siblings: ClosesSibling[] | null };

/** A row of the positive controls: the name, then the report, the PR under test and its siblings. */
export type KeepsExitOneRow = [string, RefusedMismatch, DeclaredAndResolved, ClosesSibling[] | null];
