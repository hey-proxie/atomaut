import type { Stand } from "./fixtures.types.ts";

/** A stand whose instance can be taken down, with the link that says whether it is down. */
export type DroppingStand = Readonly<{ stand: Stand; link: { down: boolean } }>;
