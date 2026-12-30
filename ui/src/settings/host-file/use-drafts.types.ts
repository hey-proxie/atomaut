import type { Drafts } from "../settings-model.types.ts";

/** What the page knows of the typed drafts: the drafts, and how to change them. */
export type DraftState = Readonly<{
  drafts: Drafts;
  /** Sets what a row's input says. */
  type: (id: string, text: string) => void;
  /** Takes the drafts of `ids` back, so those rows show what the file holds. */
  discard: (ids: readonly string[]) => void;
}>;
