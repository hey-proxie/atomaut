import type ts from "typescript";

/** `built` holds the module paths a call assembles from literal parts, the parts alone; `words` every string literal. */
export interface References { refs: Set<string>; dynamic: string[]; paths: string[]; built: string[]; words: string[] }

/** Whether a node's parent is of one kind, such as a property access. */
export type ParentCheck = (parent: ts.Node) => boolean;

/** The URL of a file, named beside the file that asks for it. */
export type FileUrl = ts.NewExpression & { arguments: ts.NodeArray<ts.StringLiteralLike> };
