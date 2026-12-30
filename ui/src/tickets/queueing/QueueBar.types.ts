import type { RefObject } from "react";

import type { ConfigView } from "../../api/types.ts";
import type { QueueOptions } from "../tickets-model.types.ts";
import type { BatchState } from "./use-queue-state.types.ts";
import type { SuggestionState } from "./use-suggestion.types.ts";

/** The props of the Run options popover: the instance's config, the queue options, the batch, what closes it, and the anchor and cog it is placed by. */
export type PopoverProps = Readonly<{ config: ConfigView; options: QueueOptions; batch: BatchState; close: () => void; anchor: RefObject<HTMLElement | null>; cog: RefObject<HTMLElement | null> }>;

/** The props of the queue bar: the selected tickets, the queue options and the batch, and what the bar does. */
export type BarProps = Readonly<{
  config: ConfigView;
  count: number;
  options: QueueOptions;
  batch: BatchState;
  busy: boolean;
  /** True while the instance cannot be reached: nothing can be queued. */
  paused: boolean;
  /** The model and effort past runs of the selected tickets' kind suggest, with its reason and sample size (A11-435). It only advises: Queue sends the batch's own choice. */
  suggestion: SuggestionState;
  onClear: () => void;
  onQueue: () => void;
}>;

/** The props of the Options button: whether the popover is open, the cog's ref, and what toggles it. */
export type OptionsButtonProps = Readonly<{ open: boolean; cog: RefObject<HTMLButtonElement | null>; onToggle: () => void }>;

/** The props of a labelled select of the popover: the field's name, the value shown, the choices, and what a pick does. */
export type ChoiceSelectProps = Readonly<{ label: string; value: string; choices: readonly string[]; onChange: (value: string) => void }>;
