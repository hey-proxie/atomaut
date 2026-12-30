import { useEffect, useState } from "react";

import type { EditFile } from "../../api/types.ts";
import { idOf, inForceOfSaved, isConflict, isSameAsFile, nameOf, restoredWords, stagedIn, stagingOf } from "../settings-model.ts";
import type { Drafts } from "../settings-model.types.ts";
import type { FailedAnswer, FileDependencies, HostFile, HostFileInputs, LandedDraftsInputs, Outcome, Review, SaveRecord } from "./use-host-file.types.ts";

/**
 * The review, save and restore of the host files, over the backend as it is (`/api/settings/preview`, `/save` and `/restore`). A change is previewed with the instance's readers, saved with
 * the preview's `base` and the dangerous keys the person named, and a save that fails leaves every change staged. A conflict is told from any other refusal by its sentence.
 * What a save has just sent stays on the rows until the page has read the file it was saved to, so the rows still show what was typed.
 * @param props the rows, drafts and reads the review works from
 * @param props.client the client the preview, save and restore are sent through
 * @param props.read reads the settings again
 * @param props.rows the rows a person may edit in place
 * @param props.drafts what has been typed into the rows
 * @param props.discard drops the drafts of the given ids
 */
export function useHostFile({ client, read, rows, drafts, discard }: HostFileInputs): HostFile {
  const [review, setReview] = useState<Review | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState<Drafts>({});
  const staging = stagingOf(rows, drafts, settled);
  useLandedDrafts({ rows, settled, setSettled, discard });
  const actions = fileActions({ client, read, review, staging, setReview, setOutcome, setBusy, setSettled });
  return { staging, review, outcome, busy, ...actions };
}

function useLandedDrafts({ rows, settled, setSettled, discard }: LandedDraftsInputs) {
  useEffect(() => {
    const landed = rows.filter((row) => settled[idOf(row)] !== undefined && isSameAsFile(row, settled[idOf(row)])).map(idOf);
    if (landed.length === 0) return;
    discard(landed);
    setSettled((before) => Object.fromEntries(Object.entries(before).filter(([id]) => !landed.includes(id))));
  }, [rows, settled, discard]);
}

function fileActions(dependencies: FileDependencies) {
  return {
    openReview: (file: EditFile) => void openReviewOf(dependencies, file),
    closeReview: () => dependencies.setReview(null),
    save: (confirmed: ReadonlySet<string>) => void saveStaged(dependencies, confirmed),
    restore: (file: EditFile) => void restoreFile(dependencies, file),
    readAgain: () => { dependencies.setOutcome(null); dependencies.read(); },
    clearOutcome: () => dependencies.setOutcome(null),
  };
}

async function openReviewOf(dependencies: FileDependencies, file: EditFile) {
  const sent = stagedIn(dependencies.staging.staged, file);
  dependencies.setBusy(true);
  dependencies.setOutcome(null);
  const answer = await dependencies.client.previewSettings(file, sent.map(({ change }) => change));
  dependencies.setBusy(false);
  if (answer.ok) dependencies.setReview({ file, preview: answer.data, sent });
  else dependencies.setOutcome(failure(file, answer));
}

async function saveStaged(dependencies: FileDependencies, confirmed: ReadonlySet<string>) {
  if (dependencies.review === null) return;
  const { file, preview, sent } = dependencies.review;
  dependencies.setBusy(true);
  const answer = await dependencies.client.saveSettings({ file, changes: sent.map(({ change }) => change), base: preview.base, confirmed: [...confirmed] });
  dependencies.setBusy(false);
  dependencies.setReview(null);
  recordSave(dependencies, { file, sent, answer });
}

function recordSave(dependencies: FileDependencies, { file, sent, answer }: SaveRecord) {
  if (!answer.ok) {
    dependencies.setOutcome(isConflict(answer.refusal) ? { kind: "conflict" } : failure(file, answer));
    return;
  }
  dependencies.setOutcome({ kind: "saved", file, backup: nameOf(answer.data.backup), inForce: inForceOfSaved(answer.data), note: answer.data.note });
  dependencies.setSettled((before) => ({ ...before, ...Object.fromEntries(sent.map(({ id, draft }) => [id, draft])) }));
  dependencies.read();
}

async function restoreFile(dependencies: FileDependencies, file: EditFile) {
  dependencies.setBusy(true);
  const answer = await dependencies.client.restoreSettings(file);
  dependencies.setBusy(false);
  if (!answer.ok) {
    dependencies.setOutcome({ kind: "failed", sentence: answer.refusal });
    return;
  }
  dependencies.setOutcome({ kind: "restored", text: restoredWords(answer.data) });
  dependencies.read();
}

/**
 * What a failed preview or save comes to: the instance's refusal, or, when no answer came at all, only what the browser said, since nothing was refused.
 * @param file the file the preview or save was for
 * @param answer the failed answer: its status and its refusal's sentence
 */
function failure(file: EditFile, answer: FailedAnswer): Outcome {
  return answer.status === 0 ? { kind: "failed", sentence: answer.refusal } : { kind: "refused", file, sentence: answer.refusal };
}
