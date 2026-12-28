// @ts-check
import { present } from "../../lib/present.ts";
import type { Subject, SubjectWithRows } from "./rows-support.types.ts";
import type { Conditional, DeferredCall, Run } from "./suite.types.ts";


/** A `run` the host refuses: every call throws, as `gh` does for a call it cannot make. */
export const refused = (): string => {
  throw new Error("HTTP 502: the host refused the call");
};

/** Whether `call` throws: a read that could not be made must not answer an empty list, and a write that could not be made must not read as done. */
export function doesThrow(call: DeferredCall): boolean {
  try {
    call();
    return false;
  } catch {
    return true;
  }
}

/**
 * Rows whose operations act on the `run` their caller hands them (`acts: "through-run"`): only those have a refused `run` to answer.
 * @param reason what the skipped check would have checked, as the end of the skip message
 * @param run the check itself, given the subject with its rows present
 */
export const withRunRows = (reason: string, run: Run<SubjectWithRows>): Conditional<Subject> => ({
  applies: ({ host }) => host.rows?.acts === "through-run", reason: `the code host has no rows that act through the caller's run (contract 1.10), so ${reason}`, run: (subject) => run({ ...subject, rows: present(subject.host.rows, "the rows of the code host") }),
});

export const withRows = (reason: string, run: Run<SubjectWithRows>): Conditional<Subject> => ({
  applies: ({ host }) => host.rows !== undefined, reason: `the code host has no rows, which are optional (contract 1.10), so ${reason}`, run: (subject) => run({ ...subject, rows: present(subject.host.rows, "the rows of the code host") }),
});
