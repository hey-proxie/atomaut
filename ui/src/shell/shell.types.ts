import type { Stand } from "../../test/fixtures.types.ts";

/** A stand-in the shell tests change as they go: the same fields as a stand, without the read-only marks. */
export type MutableStand = { -readonly [Key in keyof Stand]: Stand[Key] };
