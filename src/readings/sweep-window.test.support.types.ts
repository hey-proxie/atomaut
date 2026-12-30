import type { listed, sweepPr } from "./sweep-window.test.support.ts";

/** A comment a seeded sweep row carries. */
export type SweepComment = { body: string; createdAt: string; author?: { login: string } };

/** The rows and pull requests a world is seeded with beside the asking row. */
export type SeedRest = { sweeps: ReturnType<typeof listed>[]; comments: SweepComment[]; prs: ReturnType<typeof sweepPr>[] };
