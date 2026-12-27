import type { Node } from "typescript";

/** Each module's synchronous calls, by its path from the root. */
export type CallCounts = Readonly<Record<string, number>>;

/** The modules over their listed count, and the listed counts higher than a module needs, each as a line to print. */
export type CountJudgement = { over: string[]; unneeded: string[] };

/** What is done with one node of a module's syntax. */
export type NodeVisit = (node: Node) => void;

/** A module's text by its path from the root, null when there is none. */
export type ReadModule = (file: string) => string | null;
