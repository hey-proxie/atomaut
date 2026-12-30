// @ts-check

/** What was asked: a start, or a restart, which has retired a reviewer by the time one is started; a `restart-decision` or `restart-block` one reviews again a head that asks a decision or is blocked. */
export type Asked = "start" | "restart" | "restart-decision" | "restart-block";
