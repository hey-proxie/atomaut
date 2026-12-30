import type { Dispatch, SetStateAction } from "react";

/** Chooses another connection by its name. */
export type ConnectionSwitcher = (name: string) => void;

/** Sets the connection's name, as the shell remembers it. */
export type SetConnectionName = Dispatch<SetStateAction<string | null>>;
