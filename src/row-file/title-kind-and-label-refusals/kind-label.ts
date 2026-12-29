/**
 * The `--kind` argument of a filing and the label it means.
 */
import { DEFECT_LABEL } from "../../failures/defect-class-line.ts";
import { KIND_FLAG, KIND_LABELS } from "../issue-body-and-region-checks/filing-flags.ts";
import { isSameLabel, labelValuesFromArgv } from "./label-arguments.ts";

/**
 * `argv` with `--kind` taken out (`gh issue create` would refuse it) and the label it means put in, once: a filer who also wrote
 * `--label defect` does not get it twice.
 * @param argv the arguments the filing was asked with
 */
export function withKindLabel(argv: string[]): string[] {
  const labels = kindValuesFromArgv(argv).map((value) => KIND_LABELS[(value as keyof typeof KIND_LABELS)]).filter(Boolean);
  if (labels.length === 0) return argv;
  const kept = argv.filter((argument, i) => argument !== KIND_FLAG && argv[i - 1] !== KIND_FLAG && !argument.startsWith(`${KIND_FLAG}=`));
  const given = new Set(labelValuesFromArgv(kept).map((label) => label.toLowerCase()));
  return [...kept, ...labels.flatMap((label) => (given.has(label) ? [] : ["--label", label]))];
}

/**
 * Every `--kind` value given, in either spelling (`--kind X`, `--kind=X`); a `--kind` with nothing after it is the empty string.
 * @param argv the arguments the filing was asked with
 */
export function kindValuesFromArgv(argv: string[]): string[] {
  return argv.flatMap((argument, i) => argument === KIND_FLAG ? [argv[i + 1] ?? ""] : (argument.startsWith(`${KIND_FLAG}=`) ? [argument.slice(KIND_FLAG.length + 1)] : []));
}

/**
 * The `defect` label the filing carries, read from what was filed as `releaseExpectation` reads it, so the read-back asks for it.
 * @param filedArgv the argv that reached `gh issue create`
 */
export function kindLabelOf(filedArgv: string[]): string | null {
  return labelValuesFromArgv(filedArgv).some((label) => isSameLabel(label, DEFECT_LABEL)) ? DEFECT_LABEL : null;
}
