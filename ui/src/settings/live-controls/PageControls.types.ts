import type { ConfigView } from "../../api/types.ts";

/** The props of the model and effort selects: the config they are drawn over, how to read it again, and whether it is the kept copy. */
export type ChoicesProps = Readonly<{ config: ConfigView; refresh: () => void; cached: boolean }>;
