import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import type { Rail } from "./index.types.ts";

/** The props of the Run status rail: the status shown, and what choosing one does. */
export type RailProps = Readonly<{ filter: RunStatus | null; onChoose: (status: RunStatus | null) => void }>;

/** The props of one head of the rail: its group, the status shown, and what choosing one does. */
export type RailHeadProps = Readonly<{ head: Rail["heads"][number]; filter: RunStatus | null; onChoose: (status: RunStatus | null) => void }>;

/** The props of one status button of the rail: its name, how many runs have it, whether it is shown, and what pressing it does. */
export type RailButtonProps = Readonly<{ label: string; count: number; pressed: boolean; onPress: () => void }>;
