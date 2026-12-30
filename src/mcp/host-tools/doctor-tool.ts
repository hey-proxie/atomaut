// @ts-check
import { DOCTOR_MS } from "../../ticket-mode/after-merge/observe/host-doctor.ts";
import type { DoctorLine } from "../../ticket-mode/after-merge/observe/watch-model.types.ts";
import type { DoctorAnswer } from "../../ticket-mode/board-routes/doctor-route.types.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import { detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { READ_ONLY } from "../read-tools/read-tool.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { DoctorDependencies } from "./doctor-tool.types.ts";

/**
 * How long the read waits for the board's answer: the doctor's own limit, and half a minute for the board to answer. The board runs the doctor in a child of its own, which takes minutes, so no other read waits this long.
 */
export const DOCTOR_READ_MS = DOCTOR_MS + 30_000;

/**
 * A row's verdict: WARN for a warning, which is itself `ok`; FAIL for any other row that is not; null for one that passes. PURE.
 * @param line the doctor row to judge
 */
const verdictOf = (line: DoctorLine): "FAIL" | "WARN" | null => {
  if (line.warning === true) return "WARN";
  return line.ok ? null : "FAIL";
};

/**
 * One FAIL or WARN row: its verdict, name and detail, and its fix when it has one. PURE.
 * @param verdict the row's verdict, FAIL or WARN
 * @param line the check's own line
 * @param line.name the name of the check
 * @param line.detail what the check found
 * @param line.fix the fix for the row, when it has one
 */
const rowLine = (verdict: string, { name, detail, fix }: DoctorLine): string => `${verdict} ${name}: ${detail}${typeof fix === "string" && fix !== "" ? ` (fix: ${fix})` : ""}`;

/**
 * The doctor tool, over `dependencies`.
 * @param dependencies the board that runs the doctor
 */
export function doctorTools(dependencies: DoctorDependencies): Tool[] {
  return [
    actionTool({ name: "doctor", title: "Host doctor", annotations: READ_ONLY, inputSchema: objectSchema({ detail: DETAIL_SCHEMA }),
      description: "Run the host's atomaut doctor through the board, in a child of its own: it takes up to five minutes. Concise by default: how many checks, then each FAIL and each WARN row with its fix; "
        + "detail: true answers every row as JSON." }, (toolArguments) => doctor(dependencies, toolArguments)),
  ];
}

/**
 * `doctor(detail?)`: the host's doctor as the board ran it.
 * @param dependencies the board that runs the doctor
 * @param toolArguments the tool arguments: detail
 */
async function doctor(dependencies: DoctorDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const { lines } = (await dependencies.board.read("/api/doctor", { timeoutMs: DOCTOR_READ_MS })) as DoctorAnswer;
  return { text: isDetailWanted(toolArguments) ? detailText(lines) : conciseDoctor(lines) };
}

/**
 * The concise answer: how many checks and how many fail or warn, then each FAIL row and each WARN row; or that all pass. PURE.
 * @param lines the doctor rows, one per check
 */
export function conciseDoctor(lines: readonly DoctorLine[]): string {
  const fails = lines.filter((line) => verdictOf(line) === "FAIL");
  const warns = lines.filter((line) => verdictOf(line) === "WARN");
  if (fails.length + warns.length === 0) return `all ${lines.length} checks pass`;
  return fitLines(`${lines.length} checks: ${fails.length} FAIL, ${warns.length} WARN`, [...fails.map((line) => rowLine("FAIL", line)), ...warns.map((line) => rowLine("WARN", line))]);
}
