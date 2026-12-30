/** Types of refusable-reads. */

import type { SelectedRow } from "./answer-shapes.types.ts";
import type { ClaimedRow, LabelledRead, RowsRun } from "./record-shapes.types.ts";

/** The tick's reads under the one refusal memory. */
export interface RowsRefusableReads {
  /** For a test: a fresh process, which asks again what a limit refused. */
  forgetRefusedReads(): void;
  isRowsByLabelRead(arguments_: readonly string[]): boolean;
  /**
   * Any GraphQL list read of the tick, under the one refusal memory: a refusal for a limit stops the rest of the tick's asking and names the resource.
   * @param request the read to make
   * @param request.what the name of the resource read, for a refusal's message
   * @param request.run the runner the read is made with
   * @param request.log where the read's progress is written, when the caller wants it
   * @param request.read the read itself
   */
  readUnlessRefused<T>(request: { what: string; run: RowsRun; log?: (line: string) => void; read: () => T }): T;
  /**
   * The rows of one tracker in `state` that carry `label`, each as the `select` asked, or a THROW when they could not be read whole.
   * @param ask the label, state, fields and repository to read
   */
  readRowsByLabel(ask: LabelledRead): SelectedRow[];
  /**
   * Every open row that is `in-progress`, with body, labels and `blockedBy` edges. Throws when the list could not be read whole.
   * @param request the rows to read
   * @param request.run the runner the read is made with
   * @param request.repo the repository, as `owner/name`, when not the one the working directory belongs to
   * @param request.log where the read's progress is written, when the caller wants it
   */
  readClaimedRows(request: { run: RowsRun; repo?: string; log?: (line: string) => void }): ClaimedRow[];
}
