import type { ChildProcess } from "node:child_process";

/** A started program that waits, and whether it says it has the patch. */
export interface WaitingChild {
  child: ChildProcess;
  said: string;
}

/** Asks for a program to be ended. */
export type End = () => void;
