import type { ConfigView } from "../../api/types.ts";
import type { ChoicePart, Choices } from "./use-choices.types.ts";

/** Whether a choice picks the model or the effort. */
export type ChoiceKind = "model" | "effort";

/** A group of defaults: its heading, its words, and the two choice parts it saves. */
export type DefaultsGroup = Readonly<{ id: string; title: string; words: string; model: ChoicePart; effort: ChoicePart }>;

/** The props of the defaults section: what it shows, and where its choices go. */
export type ChoiceSectionProps = Readonly<{ config: ConfigView; choices: Choices; disabled?: boolean }>;

/** The props of one group of defaults: its heading and its two selects. */
export type ChoiceGroupProps = Readonly<{ group: DefaultsGroup; config: ConfigView; choices: Choices; writer: boolean; disabled: boolean }>;

/** The props of a group's heading. */
export type GroupHeadingProps = Readonly<{ group: DefaultsGroup }>;

/** The props of one select that saves as it changes. */
export type ChoiceControlProps = Readonly<{ id: string; part: ChoicePart; options: readonly string[]; hostDefault: string | null; choices: Choices; disabled: boolean }>;

/** The props of a labelled select: the control, and whether it chooses the model or the effort. */
export type ChoiceSelectProps = ChoiceControlProps & Readonly<{ kind: ChoiceKind }>;

/** The props of the options of a select: the host file's value, then the values offered. */
export type ChoiceOptionsProps = Readonly<{ hostDefault: string | null; options: readonly string[] }>;
