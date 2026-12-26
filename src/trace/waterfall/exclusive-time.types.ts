/**
 * The shape of how a row's time is laid out: the wall-clock each phase has to itself, and the stretches no phase covers.
 */
import type { Span } from "./index.types.ts";

/** The wall-clock each phase has to itself, and the stretches no phase covers. */
export type Partition = { exclusive: Map<string, number>; holes: Span[]; };
