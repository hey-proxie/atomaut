import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { Client } from "../api/client.ts";
import type { Answer } from "../api/answer.types.ts";
import type { EditFile, SettingsPreview, SettingsSaved } from "../api/types.ts";
import type { Row } from "../../../src/ticket-mode/settings-view/settings-view.ts";
import { sameAsFile, type Drafts, idOf, inForceOfSaved, isConflict, nameOf, restoredWords, stagedIn, stagingOf, type Staged, type Staging } from "./settings-model.ts";

/** A review that is open: the file, what the instance says a save of the staged changes would do, and the staged changes it was asked about. */
export type Review = Readonly<{ file: EditFile; preview: SettingsPreview; sent: readonly Staged[] }>;

/** What the last action came to, which the page says in a banner at its top until the next one. */
export type Outcome =
  | Readonly<{ kind: "saved"; file: EditFile; backup: string; inForce: readonly string[]; note: string | null }>
  | Readonly<{ kind: "restored"; text: string }>
  | Readonly<{ kind: "refused"; file: EditFile; sentence: string }>
  | Readonly<{ kind: "conflict" }>
  | Readonly<{ kind: "failed"; sentence: string }>;

export type HostFile = Readonly<{
  /** The changes the drafts stage, and what is wrong with a draft that does not read. */
  staging: Staging;
  review: Review | null;
  outcome: Outcome | null;
  busy: boolean;
  openReview: (file: EditFile) => void;
  closeReview: () => void;
  save: (confirmed: ReadonlySet<string>) => void;
  restore: (file: EditFile) => void;
  readAgain: () => void;
  clearOutcome: () => void;
}>;

type Inputs = Readonly<{
  client: Client;
  /** Reads the settings again, as a save and "Read the file again" do. */
  read: () => void;
  /** The rows a person may edit in place, and what has been typed into them. */
  rows: readonly Row[];
  drafts: Drafts;
  discard: (ids: readonly string[]) => void;
}>;

type FileDeps = Readonly<{
  client: Client;
  read: () => void;
  review: Review | null;
  staging: Staging;
  setReview: Dispatch<SetStateAction<Review | null>>;
  setOutcome: Dispatch<SetStateAction<Outcome | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setSettled: Dispatch<SetStateAction<Drafts>>;
}>;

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
export function useHostFile({ client, read, rows, drafts, discard }: Inputs): HostFile {
  const [review, setReview] = useState<Review | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState<Drafts>({});
  const staging = stagingOf(rows, drafts, settled);
  useLandedDrafts({ rows, settled, setSettled, discard });
  const actions = fileActions({ client, read, review, staging, setReview, setOutcome, setBusy, setSettled });
  return { staging, review, outcome, busy, ...actions };
}

function useLandedDrafts({ rows, settled, setSettled, discard }: Readonly<{ rows: readonly Row[]; settled: Drafts; setSettled: Dispatch<SetStateAction<Drafts>>; discard: (ids: readonly string[]) => void }>) {
  useEffect(() => {
    const landed = rows.filter((row) => settled[idOf(row)] !== undefined && sameAsFile(row, settled[idOf(row)])).map(idOf);
    if (landed.length === 0) return;
    discard(landed);
    setSettled((before) => Object.fromEntries(Object.entries(before).filter(([id]) => !landed.includes(id))));
  }, [rows, settled, discard]);
}

function fileActions(deps: FileDeps) {
  return {
    openReview: (file: EditFile) => void openReviewOf(deps, file),
    closeReview: () => deps.setReview(null),
    save: (confirmed: ReadonlySet<string>) => void saveStaged(deps, confirmed),
    restore: (file: EditFile) => void restoreFile(deps, file),
    readAgain: () => { deps.setOutcome(null); deps.read(); },
    clearOutcome: () => deps.setOutcome(null),
  };
}

async function openReviewOf(deps: FileDeps, file: EditFile) {
  const sent = stagedIn(deps.staging.staged, file);
  deps.setBusy(true);
  deps.setOutcome(null);
  const answer = await deps.client.previewSettings(file, sent.map(({ change }) => change));
  deps.setBusy(false);
  if (answer.ok) deps.setReview({ file, preview: answer.data, sent });
  else deps.setOutcome(failure(file, answer));
}

async function saveStaged(deps: FileDeps, confirmed: ReadonlySet<string>) {
  if (deps.review === null) return;
  const { file, preview, sent } = deps.review;
  deps.setBusy(true);
  const answer = await deps.client.saveSettings({ file, changes: sent.map(({ change }) => change), base: preview.base, confirmed: [...confirmed] });
  deps.setBusy(false);
  deps.setReview(null);
  recordSave(deps, { file, sent, answer });
}

function recordSave(deps: FileDeps, { file, sent, answer }: Readonly<{ file: EditFile; sent: readonly Staged[]; answer: Answer<SettingsSaved> }>) {
  if (!answer.ok) {
    deps.setOutcome(isConflict(answer.refusal) ? { kind: "conflict" } : failure(file, answer));
    return;
  }
  deps.setOutcome({ kind: "saved", file, backup: nameOf(answer.data.backup), inForce: inForceOfSaved(answer.data), note: answer.data.note });
  deps.setSettled((before) => ({ ...before, ...Object.fromEntries(sent.map(({ id, draft }) => [id, draft])) }));
  deps.read();
}

async function restoreFile(deps: FileDeps, file: EditFile) {
  deps.setBusy(true);
  const answer = await deps.client.restoreSettings(file);
  deps.setBusy(false);
  if (!answer.ok) {
    deps.setOutcome({ kind: "failed", sentence: answer.refusal });
    return;
  }
  deps.setOutcome({ kind: "restored", text: restoredWords(answer.data) });
  deps.read();
}

/**
 * What a failed preview or save comes to: the instance's refusal, or, when no answer came at all, only what the browser said, since nothing was refused.
 * @param file the file the preview or save was for
 * @param answer the failed answer: its status and its refusal's sentence
 */
function failure(file: EditFile, answer: Readonly<{ status: number; refusal: string }>): Outcome {
  return answer.status === 0 ? { kind: "failed", sentence: answer.refusal } : { kind: "refused", file, sentence: answer.refusal };
}
