import type { Severity } from "../drain-order.types.ts";
import type { HELD_WHYS } from "./held.ts";
import type { Place } from "./place.types.ts";

/** Why a filing is held: one of `HELD_WHYS` in `held.ts`, which says what each is. */
export type HeldWhy = (typeof HELD_WHYS)[number];

/** What says one filing is held, apart from its id: its title, the run whose worker found it (null for the board's own detector), why, the escalation item it names, and its severity when it has one. A finding has the `place` it names, when it names one (HEY-628). A shared reason has the `tickets` whose places give it (HEY-656), and the names of those `places`, which a dismissal of it keeps (HEY-720). A gathered one also has the rule it matched, the repositories it is about, and whether its run worked in a moved one, which a run off the queue no longer says (HEY-609). */
export type HeldMeta = Readonly<{ title: string; runKey: string | null; why: HeldWhy; escalation: string | null; severity?: Severity; rule?: string; repositories?: readonly string[]; moved?: true; place?: Place; tickets?: readonly string[]; places?: readonly string[] }>;

/** One held filing, and since when the board has seen it. */
export type HeldEntry = HeldMeta & Readonly<{ id: string; since: number | null }>;

/** One member of a group: a held filing, and the run that found it. */
export type HeldMember = Readonly<{ id: string; runKey: string | null; title: string }>;

/** Held filings that say the same thing: the oldest member's id and title stand for the group, and its severity is its most serious member's. */
export type HeldGroup = Readonly<{ id: string; title: string; members: readonly HeldMember[]; why: HeldWhy; escalation: string | null; since: number | null; severity?: Severity; rule?: string }>;

/** The least two titles must have in common to be the same finding: how many tokens they share, and how much of the lighter title's weight those are. */
export type Likeness = Readonly<{ sharedTokens: number; similarity: number }>;
