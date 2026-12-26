/**
 * The fixtures the org-retro tests share: the clock of the window, the one hand-fix the ledger reads, and whether the checkout carries the text the ceo.md subtests read.
 */
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { readLedger as readHandFixLedger } from "../../failures/hand-fix-ledger.ts";

export const HOUR_MS = 3_600_000;
export const NOW = Date.parse("2026-10-02T00:00:00Z");

/** One merged change a human account authored, inside the ledger's 14-day window ending at NOW: the ledger's own reading of it is a count of 1. */
const HUMAN_CHANGE = { key: "pr:2883", number: 2883, title: "a hand fix", at: "2026-09-30T12:00:00Z", author: "DanBeckDev", actors: ["DanBeckDev"], body: "" };
export const HAND_FIXES_ONE = readHandFixLedger({ read: () => [HUMAN_CHANGE], now: new Date(NOW) });

/** These subtests read a11ign's own ci.yml and ceo.md. The fixture's ci.yml has no `deliberateRefusals` job and its ceo.md has no "The daily retrospective" section, so the section and the bounds are absent there. */
export const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's ci.yml has no deliberateRefusals job and its ceo.md has no \"The daily retrospective\" section: these subtests read a11ign's own text, which only the a11ign checkout carries";
