import type { useChoices } from "./use-choices.ts";
import type { useConnectionState } from "./use-connection-state.ts";

export type ConnectionState = ReturnType<typeof useConnectionState>;

export type Choices = ReturnType<typeof useChoices>;

/** Chooses an Assignee scope. */
export type ChooseScope = (next: string) => void;

/** Chooses a project by its name. */
export type ChooseProject = (name: string) => void;
