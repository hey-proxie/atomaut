import type { BodyReport, BodyReportInput, DiffReading } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { VerifyReading } from "../specs/verify-stamp.ts";

/** What a body check reports: whether the body may be sent, and the lines CI's acceptance job would print for it. */
export type BodyCheck = { ok: boolean; lines: string[] };

/** The seams of a body check: the command runner, the tree's diff, the row labels reader, the file reader and the reports to run. */
export type CheckBodyOptions = {
  run?: (command: string) => number;
  diff?: DiffReading;
  rowLabels?: BodyReportInput["rowLabels"];
  readFile?: (path: string) => string;
  reports?: BodyReport[];
};

/** The input of the verify stamp step: the operation, its arguments, the body, the stamp reader and the printers. */
export type VerifyStampStepInput = {
  mode: string;
  rest: string[];
  body: string;
  verifyStamp?: (body: string) => VerifyReading;
  out: (line: string) => void;
  err: (line: string) => void;
};
