import type { SaveState } from "./use-choices.types.ts";

/** The props of the quiet state text beside a control: the save state of the control. */
export type SaveStateTextProps = Readonly<{ state: SaveState }>;
