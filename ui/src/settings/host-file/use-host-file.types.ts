import type { Dispatch, SetStateAction } from "react";

import type { Row } from "../../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { Answer } from "../../api/answer.types.ts";
import type { Client } from "../../api/client.ts";
import type { EditFile, SettingsPreview, SettingsSaved } from "../../api/types.ts";
import type { Drafts, Staged, Staging } from "../settings-model.types.ts";

/** A review that is open: the file, what the instance says a save of the staged changes would do, and the staged changes it was asked about. */
export type Review = Readonly<{ file: EditFile; preview: SettingsPreview; sent: readonly Staged[] }>;

/** What the last action came to, which the page says in a banner at its top until the next one. */
export type Outcome =
  | Readonly<{ kind: "saved"; file: EditFile; backup: string; inForce: readonly string[]; note: string | null }>
  | Readonly<{ kind: "restored"; text: string }>
  | Readonly<{ kind: "refused"; file: EditFile; sentence: string }>
  | Readonly<{ kind: "conflict" }>
  | Readonly<{ kind: "failed"; sentence: string }>;

/** The host file state the settings page draws: the staged changes, the review and the outcome, and the actions on them. */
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

/** The inputs of the host file review: the client, the reads, the rows and the drafts. */
export type HostFileInputs = Readonly<{
  client: Client;
  /** Reads the settings again, as a save and "Read the file again" do. */
  read: () => void;
  /** The rows a person may edit in place, and what has been typed into them. */
  rows: readonly Row[];
  drafts: Drafts;
  discard: (ids: readonly string[]) => void;
}>;

/** What the review's actions work from: the client, the state they set, and what is staged. */
export type FileDependencies = Readonly<{
  client: Client;
  read: () => void;
  review: Review | null;
  staging: Staging;
  setReview: Dispatch<SetStateAction<Review | null>>;
  setOutcome: Dispatch<SetStateAction<Outcome | null>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setSettled: Dispatch<SetStateAction<Drafts>>;
}>;

/** The inputs of the effect that drops the drafts a save has landed in the file. */
export type LandedDraftsInputs = Readonly<{ rows: readonly Row[]; settled: Drafts; setSettled: Dispatch<SetStateAction<Drafts>>; discard: (ids: readonly string[]) => void }>;

/** A save as the review records it: the file, the changes it sent, and what the instance answered. */
export type SaveRecord = Readonly<{ file: EditFile; sent: readonly Staged[]; answer: Answer<SettingsSaved> }>;

/** A preview or save that the instance refused or never answered: its status, and the sentence it gave. */
export type FailedAnswer = Readonly<{ status: number; refusal: string }>;
