export type Login = { status: string | Error; probe: boolean; statusAsked: number; probeAsked: number };

/** One requeue a run was given, as its log says it: why it was queued again. */
export type RequeueEvent = { kind: "requeued"; why: string };
