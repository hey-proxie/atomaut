import type { SchemaEntry } from "../../../src/ticket-mode/config-schema/config-schema.types.ts";
import type { Fetch } from "../../src/api/request.types.ts";
import type { Change, ChoiceView, QueueView, SavedChoice, SettingsPreview, SettingsRestored, SettingsSaved, SettingsView } from "../../src/api/types.ts";
import type { Failure, Request, Stand } from "../fixtures.types.ts";

/** A setting's entry in the schema, as the settings view reads it. */
export type Entry = SchemaEntry;

/** What the instance has in its files, as the boards' instance does: the writer on opus, the design tools off, and `/home/agents` as home. */
export type Files = Readonly<{ host: Record<string, unknown>; project: Record<string, unknown> | null; hostRefusal: string | null; notes: readonly string[] }>;

/** What a call to a Settings route is answered with, or the failure the instance refuses it with. */
export type Answered<T> = T | Failure;

/** The instance's state and answers. Every field is optional; the defaults behave as the instance does. */
export type SettingsStand = {
  /** The view `/api/settings` answers with, read each time so a check can change what the next read says. */
  view: () => SettingsView;
  viewFails?: Failure;
  /** The hash of the file the page reads: a save of any other `base` is the conflict. A check changes it to make the file change under the page. */
  base: string;
  /** The choice as saved, which `/api/choice` changes a part of. */
  choice: SavedChoice;
  max: number;
  paused: boolean;
  /** The runs `/api/queue` lists beside `max` and `paused`, which it reads from here so a change the page makes is what the next read says. */
  entries: readonly unknown[];
  /** Paths (by their end) whose request gets no answer at all, as when the browser cannot send it. */
  drops?: readonly string[];
  /** Replaces the instance's own answer to a call, by route. */
  answers: Partial<{
    preview: (body: { file: string; changes: readonly Change[] }) => Answered<SettingsPreview>;
    save: (body: { file: string; changes: readonly Change[]; base: string; confirmed?: readonly string[] }) => Answered<SettingsSaved>;
    restore: (body: { file: string }) => Answered<SettingsRestored>;
    choice: (body: Partial<SavedChoice>) => Answered<ChoiceView>;
    max: (body: { max: number }) => Answered<QueueView>;
    paused: (body: { paused: boolean }) => Answered<QueueView>;
  }>;
  /** The instance's state becomes `fields`, as a save or a change on the host does, so the next read says it. */
  change: (fields: Partial<Omit<SettingsStand, "change">>) => void;
};

/** The options of `viewOf`: the host and project files, the keys the view has rows for, the workers the queue has, and the choice saved over the defaults. */
export type ViewOfOptions = Readonly<{ files?: Files; keys?: readonly string[]; max?: number; saved?: Partial<SavedChoice> }>;

/** The reply a stand-in gives a call: its status and its JSON body. */
export type SettingsReply = { status: number; body: string };

/** The `fetch` of the Settings component checks, which also records the paths and requests it is called with. */
export type SettingsFetch = Fetch & Readonly<{ paths: string[]; requests: Request[] }>;

/** The inputs of one call to the Settings `fetch`: the shell's stand-in, the Settings state, and what the call records into. */
export type SettingsCallInputs = Readonly<{ stand: Stand; state: SettingsStand; inner: Fetch; paths: string[]; requests: Request[] }>;

/** A Settings call as the stand-in reads it: its method and its parsed body. */
export type SettingsCall = Readonly<{ method: string; body?: unknown }>;

/** The body of a preview: the file and the changes it lists. */
export type PreviewBody = { file: string; changes: readonly Change[] };

/** The body of a save: the file, its changes, the base the page read, and the keys the person confirmed. */
export type SaveBody = { file: string; changes: readonly Change[]; base: string; confirmed?: readonly string[] };

/** The body of a restore: the file to restore. */
export type RestoreBody = { file: string };

/** The body of a change to the number of workers. */
export type MaxBody = { max: number };

/** The body of a change to the pause. */
export type PausedBody = { paused: boolean };
