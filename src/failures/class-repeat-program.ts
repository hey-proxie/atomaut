// @ts-check
/**
 * The class-repeat facts: which failure classes have a second occurrence, read from the closed rows and the failure ledger.
 * The gate counts labels, so no model judges membership, and a defect pull request never edits the index.
 * A leaf: it imports no org-health or work-gate name (the signal's name and the order text live there), so both can import it.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { homeProjectDeclaration } from "../project/project-config.ts";
export { CLASS_LABEL_PREFIX, FAILURE_CLASSES_PATH } from "../class-repeat/failure-class-index.ts";

/** Why `row-file` may run from the primary checkout the gate lives in: `launchGate` prints this, so the exception is in the log and not in somebody's memory. */
const LAUNCH_REASON = "class-repeat files the class row from the gate's own checkout (" + homeProjectDeclaration().tracker[0].repo + "#4451)";

/** `row-file` as a program: the gate runs from the primary checkout, which `row-file` refuses without the printed override. Throws with `row-file`'s own stderr on a refusal.
 * @param argv the arguments for `row-file`, without its program path
 */
export function runRowFile(argv: string[]): string {
  const program = fileURLToPath(new URL("../commands/row-file-cli.ts", import.meta.url));
  return execFileSync(process.execPath, [program, ...argv], { encoding: "utf8", env: { ...process.env, A11Y_POLICY_LAUNCH_REASON: LAUNCH_REASON }, stdio: ["ignore", "pipe", "pipe"] });
}
