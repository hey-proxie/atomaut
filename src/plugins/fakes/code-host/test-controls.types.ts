import type { CodeHost } from "../../contracts/code-host.types.ts";

/** The seat a fake's push access is seeded on: the host's push answer. */
export type PushAccessSeat = { canPushTo?: CodeHost["canPushTo"] };
