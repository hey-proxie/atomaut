import type ts from "typescript";

import type { Unreadable } from "../../src/lib/unreadable.types.ts";
import type { Module, Place } from "./index.types.ts";

/** A path as far as it is read, or why it cannot be. */
export type Read = Place[] | Unreadable;

/** Whether `node` of `module` may name a path inside the repository: the tracer's answer, where it cannot tell. */
export type RepositoryCheck = (node: ts.Expression, module: Module) => boolean;

/** What a walk reads from a function's body, once it is followed. */
export type ReadAction = () => Read;
