import type { EditFile } from "../api/types.ts";
import { unsavedWords } from "./settings-model.ts";

type Props = Readonly<{ files: readonly Readonly<{ file: EditFile; count: number }>[]; busy: boolean; onDiscard: (file: EditFile) => void; onReview: (file: EditFile) => void }>;

/**
 * The bar that stays at the foot of the page while changes are staged: how many, in which file, Discard to take them back and Review changes to see what the instance's readers say.
 * One bar for each file with a change, since a review and a save are one file each.
 * @param props the bars' settings
 * @param props.files the files with changes, each with how many changes it holds
 * @param props.busy whether the review buttons are disabled
 * @param props.onDiscard takes back the changes to a file
 * @param props.onReview opens the review of a file's changes
 */
export function UnsavedBars({ files, busy, onDiscard, onReview }: Props) {
  if (files.length === 0) return null;
  return (
    <div className="unsaved-stack">
      {files.map(({ file, count }) => unsavedBar({ file, count, label: files.length > 1 ? `Unsaved changes in ${file}` : "Unsaved changes", busy, onDiscard, onReview }))}
    </div>
  );
}

function unsavedBar({ file, count, label, busy, onDiscard, onReview }: Readonly<{ file: EditFile; count: number; label: string; busy: boolean; onDiscard: (file: EditFile) => void; onReview: (file: EditFile) => void }>) {
  return (
    <div key={file} role="region" aria-label={label} className="unsaved-bar">
      <span className="unsaved-count">{unsavedWords(count)}</span>
      <span className="unsaved-file">{file}</span>
      <span className="unsaved-spacer" />
      <button type="button" className="ghost" onClick={() => onDiscard(file)}>Discard</button>
      <button type="button" className="primary" disabled={busy} onClick={() => onReview(file)}>Review changes</button>
    </div>
  );
}
