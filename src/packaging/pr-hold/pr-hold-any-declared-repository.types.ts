import type { Repos } from "./pr-hold-any-declared-repository.test.support.types.ts";

/** A referenced item's resolved facts as the gate reads them: whether it is open, closed or merged, its labels, and when it resolved and last changed. */
export type Fact = { state: "open" | "closed" | "merged"; labels: string[]; resolvedAt: number | null; changedAt: number | null };

/** The switches of a release in a test: `ok` is whether the release reports success, true by default. */
export type LiftSwitches = { ok?: boolean };

/** A pull request or item the gate must not lift, with its name, the item as the gate reads it, and the facts about each referenced item. */
export type NegativeCase = { name: string; raw: Record<string, unknown>; facts: Record<string, Fact> };

/** What the fake `gh` keeps in its state file: the repositories, and every call made to it. */
export type FakeState = { repos: Repos; calls: string[][] };
