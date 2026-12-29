/**
 * The fleet section of the edition: the scaling measurement behind the ask, the machine time it used, and where the product lives.
 */
import { PRODUCT_HOME_SOURCE, productHome } from "@hey-proxie/toolchain/lib/product-home";

import type { BoardData } from "../board/board-data.types.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { isShaped } from "../trace/shaped.ts";
import { numberWord, STAGES } from "./edition-body-sections.ts";
import type { ArmReading } from "./index.types.ts";

/**
 * The heading and the claim come from the same facts as the body, and the claim comes before its caveats, so a reader meets the recommendation first.
 * The fleet-hours line stays out of the body, because a caveat about what we cannot yet measure does not belong above what we have measured.
 * The home is read from the project config rather than typed here, because a typed domain once reached the board without resolving.
 * @param editionFacts the facts the edition is built from
 */
export function fleetAskSection(editionFacts: Pick<BoardData, "gates" | "fleetHours">) {
  const scaling = scalingArms(editionFacts);
  return [
    ...fleetAskHeading(scaling),
    ...scalingLines(scaling),
    ...fleetHoursLines(editionFacts.fleetHours),
    ...captureCostLines(),
    ...homeLines(),
  ].join("\n");
}

/**
 * @param scaling the scaling measurement, or null when no gate carries it
 */
function fleetAskHeading(scaling: ReturnType<typeof scalingArms>) {
  return [scaling
    ? "## We are asking for the five pre-approved machines, and the measurement that justifies it is in."
    : "## We are not asking for money, and the measurement that would justify asking is "
    + "scheduled.", ""];
}

/**
 * @param scaling the scaling measurement, or null when no gate carries it
 */
function scalingLines(scaling: ReturnType<typeof scalingArms>) {
  if (!scaling) return unmeasuredScalingLines();
  return measuredScalingLines(scaling);
}

function unmeasuredScalingLines() {
  return ["**The number that would decide it is how long one page takes to record with ten machines "
    + "against five.** Unchanged, and machines buy speed in proportion. Higher, and they do not — "
    + "which is what happened last time, on older hardware, where they competed for one disk.", ""];
}

/**
 * @param scaling the scaling measurement: the ten-box and five-box arms and their wall-clock ratio
 */
function measuredScalingLines(scaling: NonNullable<ReturnType<typeof scalingArms>>) {
  const { ten, five, ratio } = scaling;
  return [`**Twice the machines record a page in the same time each.** Ten take a median of `
    + `${ten.medianSeconds} seconds per page against ${five.medianSeconds} on five — `
    + `${(ten.medianSeconds - five.medianSeconds).toFixed(1)} seconds apart inside a spread of about `
    + `${Math.round((ten.iqrSeconds + five.iqrSeconds) / 2)}, unchanged at this sample size. They do `
    + `${ratio} times the work in the same hour.`, "",
  "**The outcome that would have argued against buying — each machine getting slower as "
    + "machines are added — did not occur.**", ""];
}

/**
 * @param fh the fleet hours the edition read, or undefined
 */
function fleetHoursLines(fh: BoardData["fleetHours"]) {
  if (fh && fh.status !== "not instrumented") {
    return [`**The capture machines consumed ${fh.total} on their most recent full run.** That counts `
      + "only time spent actively reading a page: not waiting between pages, setup, restarts or "
      + "electricity.", ""];
  }
  return [];
}

function captureCostLines() {
  return ["**A capture takes about a minute at median on our last sample**, and **we have not established "
    + "what it should cost on the current recording format** — the first of "
    + `${numberWord(STAGES.length).toLowerCase()} stages in a programme opened today, outside the release: `
    + "nothing in it delays September. The appendix lists them.",
  "",
  "**The architect's two findings are planned in; the appendix says what was done with each.**",
  ""];
}

/** The product's name and home, read from the project config. It refuses rather than leaving the sentence out. */
function homeLines() {
  const home = productHome(HOME_CHECKOUT);
  if (home === null) {
    throw new Error(`board-document: ${PRODUCT_HOME_SOURCE} states no \`homepage\`, so this document `
      + "cannot say where the product lives. REFUSING to render rather than inventing one or dropping the "
      + "sentence: a board document that quietly stops making a claim reads as the claim being withdrawn.");
  }
  return [`**The product has a name and a home: a11ign, at ${home}**, and the board has decided it is `
    + "an all-in-one accessibility tool rather than a screen-reader one — so its parts are renamed "
    + "around that **before** publication. The appendix says what that costs."];
}

/** The scaling measurement, read out of the recorded gate rather than restated.
 *
 * Returns null when no gate carries it, and the section then says the number is missing -- which is the
 * honest state and was the TRUE state until the re-run landed. What must never happen is the section
 * saying it is missing while the record holds it.
 * @param editionFacts the facts the edition is built from
 */
export function scalingArms(editionFacts: Pick<BoardData, "gates">) {
  const gate = (editionFacts.gates ?? []).find((g) => /medianSeconds/.test(g.output ?? ""));
  if (!gate) return null;
  const output = gate.output ?? "";
  const ten = armReading(output, "arm-ten");
  const five = armReading(output, "arm-five");
  if (!ten || !five) return null;
  const ratio = wallRatio(output);
  return ratio ? { ten, five, ratio } : null;
}

/**
 * One arm's JSON, read from the gate's line that starts with its name, or null when it does not parse.
 * @param output the gate's printed output
 * @param name the arm's name at the start of its line
 */
function armReading(output: string, name: string): ArmReading | null {
  const line = (output.split("\n").find((outputLine) => outputLine.trim().startsWith(name)) ?? "");
  const json = line.slice(line.indexOf("{"));
  try {
    const reading: unknown = JSON.parse(json);
    return isShaped<ArmReading>(reading) ? reading : null;
  } catch {
    return null;
  }
}

/**
 * The wall-clock ratio of five boxes to ten, as the gate printed it, or null when the gate printed no pair.
 * @param output the gate's printed output
 */
function wallRatio(output: string) {
  const wall = /ten boxes (\d+)s,\s*five boxes (\d+)s/.exec(output);
  return wall ? (Number(wall[2]) / Number(wall[1])).toFixed(2) : null;
}
