import type { KeyboardEvent, RefObject } from "react";

import type { SettingsPreview } from "../../api/types.ts";
import type { Review } from "./use-host-file.types.ts";

/** The props of the review dialog: the staged changes of one file, and what its buttons do. */
export type ReviewDialogProps = Readonly<{ review: Review; busy: boolean; onBack: () => void; onSave: (confirmed: ReadonlySet<string>) => void }>;

/** What the review frame draws: the dialog's focus and keys, and the review's changes and buttons. */
export type ReviewFrameProps = Readonly<{
  file: Review["file"];
  preview: SettingsPreview;
  dialog: RefObject<HTMLDivElement | null>;
  onKeyDown: (event: KeyboardEvent) => void;
  dangerous: readonly string[];
  ready: boolean;
  ticked: ReadonlySet<string>;
  toggleTick: (key: string) => void;
  busy: boolean;
  onBack: () => void;
  onSave: (confirmed: ReadonlySet<string>) => void;
}>;

/** The props of the body of the review: the preview's changes, and which of them are ticked. */
export type ReviewBodyProps = Readonly<{ preview: SettingsPreview; dangerous: readonly string[]; ticked: ReadonlySet<string>; toggleTick: (key: string) => void }>;

/** One change of the review: what it was, what it becomes, and, if dangerous, its tick. */
export type ReviewChangeProps = Readonly<{ change: SettingsPreview["changes"][number]; dangerous: readonly string[]; ticked: ReadonlySet<string>; toggleTick: (key: string) => void }>;

/** The warning and tick of a dangerous change. */
export type ReviewDangerProps = Readonly<{ change: SettingsPreview["changes"][number]; ticked: ReadonlySet<string>; toggleTick: (key: string) => void }>;

/** The foot of the review: Back, and Save, which is offered once every dangerous change is ticked. */
export type ReviewFootProps = Readonly<{ file: Review["file"]; ready: boolean; ticked: ReadonlySet<string>; busy: boolean; onBack: () => void; onSave: (confirmed: ReadonlySet<string>) => void }>;
