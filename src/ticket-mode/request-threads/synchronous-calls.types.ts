import type { Node } from "typescript";

/** Each module's synchronous calls, by its path from the root. */
export type CallCounts = Readonly<Record<string, number>>;

/** The modules over their listed count, and the listed counts higher than a module needs, each as a line to print. */
export type CountJudgement = { over: string[]; unneeded: string[] };

/** The names a module binds to a synchronous function, and to a whole module that has them. */
export type ModuleBindings = { functions: Set<string>; objects: Set<string> };

/** What is done with one node of a module's syntax. */
export type NodeVisit = (node: Node) => void;

/** A module's text by its path from the root, null when there is none. */
export type ReadModule = (file: string) => string | null;
