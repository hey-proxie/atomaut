/** The fixtures the tests of `closes-mismatch-check.test.ts` share with the tests moved out of it. */

import type { ClosesDeclaration } from "../../acceptance-commands/command-classes-and-declarations.ts";

export const CLOSES = (numbers: number[]): ClosesDeclaration => ({ kind: "closes", numbers });

export const sibling = (number: number, resolved: number[] = []) => ({ number, resolved });

export const THREE_DEAD = [sibling(1), sibling(2), sibling(3)];

export const LONE = { declared: [2810], resolved: [] as number[] };

export const openPr = (number: number, body: string, resolved: number[] = []) => ({ number, body, resolved });
