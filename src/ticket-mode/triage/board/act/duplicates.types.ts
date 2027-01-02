/** Types of `duplicates.ts`. */
import type { Standing } from "../standing.types.ts";

export type Addition = Readonly<{ key: string; members: readonly Standing[]; isOpen: boolean }>;
