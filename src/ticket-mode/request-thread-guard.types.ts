// @ts-check
/** What the walk over the request thread's imports reached: the modules it visits, and the edges it cuts at an exception. */
export type WalkResult = Readonly<{ reached: Set<string>; cut: Set<string> }>;
