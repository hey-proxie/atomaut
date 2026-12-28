import type ts from "typescript";

export type NamedDeclaration = ts.FunctionDeclaration | ts.ClassDeclaration | ts.EnumDeclaration | ts.ModuleDeclaration;

/** A variable a statement binds, with its declaration and whether it is exported. */
export interface VariableBinding { name: string; declaration: ts.VariableDeclaration; exported: boolean }
