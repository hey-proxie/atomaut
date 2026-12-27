/**
 * #4635: REVIEW DEPTH, how hard a pull request's reviewer looks: `light` for a docs or test-only change, `normal` for the ordinary case, `full` for anything risky.
 * An order that carries a depth has its reviewer started with that depth's effort (`depthEffort`, `ticket-mode/reviewer-gate/reviewer-invocation.ts`).
 */
export type Depth = "light" | "normal" | "full";
