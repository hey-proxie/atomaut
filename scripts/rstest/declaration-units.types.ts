import type ts from "typescript";

import type { FileUnits, Unit } from "./index.types.ts";

/** A unit of a text just read, with its syntax node. Never kept: the node holds the whole tree of its file (HEY-618). */
export interface ReadUnit extends Unit { node: ts.Node }

/** The units of a text just read, each with its node. */
export type ReadFile = FileUnits<ReadUnit>;

export type NamedDeclaration = ts.FunctionDeclaration | ts.ClassDeclaration | ts.EnumDeclaration | ts.ModuleDeclaration;

/** A variable a statement binds, with its declaration and whether it is exported. */
export interface VariableBinding { name: string; declaration: ts.VariableDeclaration; exported: boolean }
