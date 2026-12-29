import type { RawWaitRow } from "../../holds/wait-condition.types.ts";
import { labelsOf } from "../vocabulary.ts";

/**
 * WHICH ROWS ARE THE FLEET BATCH -- ONE SPELLING, IMPORTED BY BOTH FEEDERS (#2443).
 *
 * The batch used to be scoped by the version-one-path MILESTONE, and `fleet-gated-nightly.ts` carried
 * its own copy of that constant. A `fleet-gated` label means "the acceptance needs a fleet run"; a
 * milestone means "on the version-one path". Those are different questions, so a `fleet-gated` row filed
 * off-path, or moved there by #2273's sort, was invisible to `orchestrator` and nothing said so (#2212 sat
 * on `Out of release` for hours on 2026-09-24 until `product-manager` moved it back by hand).
 *
 * THE LABEL, AND THE ROW'S OWN WAITING FIELDS, AND NOTHING ELSE. `listArgs` is the `gh issue list` half
 * for the feeder that queries; `matches` is the local half for the feeder that already holds every open
 * row. Two feeders reading one object cannot disagree about the population again.
 */
export const FLEET_GATED_SELECTOR = Object.freeze({
  label: "fleet-gated",
  listArgs: Object.freeze(["--label", "fleet-gated"]),
  matches: (row: RawWaitRow) => labelsOf(row).includes("fleet-gated"),
});
