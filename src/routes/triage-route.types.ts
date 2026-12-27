import type { Label, Said, Triage } from "./triage-provider.types.ts";
/** What was decided about one asked order: the ledger line the row calls `triage: { route, via, confidence }`. `reason` is carried when `via` is `none`: why nobody answered (a key that could not be read, a refusal, a timeout), which the outage cannot otherwise be diagnosed from. */
export type Routing = { route: Label; via: Triage["via"]; confidence?: number; reason?: string };
/** Every asked order, held or not -- the list the measurement reads. `answers` are the values composed into the route; `said` is what the provider answered to each question before any floor, so a floor can be tuned from a replay. */
export type Asked = { at: number; causeKey: string; session: string; triage: Routing; held: boolean; answers?: Record<string, string>; said?: Record<string, Said> };
/** What came of a held order: it was offered again after its delivery. `proxy` says what that does and does not show. */
export type Outcome = { at: number; causeKey: string; session: string; deliveredAt: number; "needed-action": true; proxy: string };
/** One line of the digest log: an asked order, a delivery of held items, or an outcome. */
export type DigestLine = { asked: Asked; prompt?: string } | { delivered: string[]; at: number; carrier: string } | { outcome: Outcome };
/** One UTC day of `asked` lines: how many were asked, how many of those were held, and whether the day is an incident. */
export type DigestDay = { day: string; asked: number; held: number; share: number; incident: boolean };
/** The asks and the held asks counted for one UTC day. */
export type DayCount = { asked: number; held: number };
/** The digest share of every day, and how many lines could not be read. */
export type DigestShare = { days: DigestDay[]; unreadable: number };
/** A line of the digest log as JSON, with its `asked` part possibly missing or partial. */
export type PartialLine = Partial<DigestLine> & { asked?: Partial<Asked> };
/** The facts of one asked line the share counts: when it was asked and whether it was held. */
export type AskedFacts = { at: number; held: boolean };
