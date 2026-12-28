import type ts from "typescript";

import type { Home, Linked } from "./name-homes.types.ts";

/** A source file the analysis reads: its repo-relative path and its text. */
export type Source = { path: string; text: string };
/** A function the analysis reads: a declaration, an arrow function or a function expression. */
export type FunctionLike = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;
/** The functions of a module by name, with the node of each and whether it is exported. */
export type Functions = Map<string, { node: FunctionLike; exported: boolean }>;
/** A module as the analysis reads it: its file, parsed source, functions and what it links to. */
export type Module = Linked & { file: string; sf: ts.SourceFile; fns: Functions };
/** The modules of the tool's scripts, by path. */
export type Modules = Map<string, Module>;
/** A defaulted spawn seam: a parameter, destructured element or alias whose default reaches `gh` or the machine. */
export type Seam = {
  file: string; fn: string; line: number; key: string; dflt: string;
  shape: "destructured" | "positional" | "body-destructured" | "alias" | "nullish"; index?: number; live?: boolean;
  /** What the default reaches: `gh` through a spawn (live when it spends it), or the machine through a live root (always live). */
  reach: "gh" | "machine";
};
/** A function that calls a live seam's function without injecting it. */
export type Carrier = { file: string; fn: string; calls: string; key: string };
/** A test call that reaches a live seam without injecting it. */
export type Finding = { test: string; line: number; fn: string; via: string };
/** What a default named `name` reaches: the machine through a live root, `gh` (or any program) through a module function that spawns, or nothing (null). */
export type ReachOf = (name: string) => Seam["reach"] | null;
/** What a scan of the tests reads: the tests, the modules they import, the live seams, and the functions that call one uninjected. */
export type TestScan = { tests: Source[]; modules: Modules; live: Seam[]; carriers: Carrier[] };
/** The sources the seam analysis is handed: the tool's scripts and its test files. */
export type SeamSources = { scripts: Source[]; tests: Source[] };
/** The test calls that reach a live seam uninjected, and how many calls were examined. */
export type TestCallFindings = { findings: Finding[]; examined: number };
/** What one test call reaches: how many live seams or carriers it matched, and the ones it reaches uninjected. */
export type CallReach = { examined: number; uninjected: { fn: string; via: string }[] };
/** The question asked of one call's hand-off: the modules, the file and function it is in, the name, and the spending names so far. */
export type HandOnQuery = { modules: Modules; file: string; node: FunctionLike; name: string; spends: Set<string> };
/** A function a name means, with its home and its node. */
export type FunctionAt = Home & { node: FunctionLike };
/** Called with each node of a function's own body. */
export type NodeVisitor = (node: ts.Node) => void;
/** The module and function name a seam is declared in. */
export type FunctionSeamScope = { mod: Module; fn: string };
/** The inputs for the seams declared by one function: its node and what its defaults reach. */
export type FunctionSeamInput = FunctionSeamScope & { node: FunctionLike; reachOf: ReachOf };
/** The inputs for the seams declared by one parameter of a function. */
export type ParameterSeamInput = FunctionSeamScope & { parameter: ts.ParameterDeclaration; index: number; reachOf: ReachOf };
/** The inputs for the seams of a destructuring pattern's elements. */
export type DestructuredSeamsInput = FunctionSeamScope & { elements: ts.NodeArray<ts.BindingElement>; reachOf: ReachOf; shape: Seam["shape"] };
/** The inputs for the seam of one destructured element. */
export type BindingElementSeamInput = FunctionSeamScope & { el: ts.BindingElement; reachOf: ReachOf; shape: Seam["shape"] };
/** The inputs for the seams of one declaration in a function's body. */
export type BodyDeclarationInput = FunctionSeamScope & { descendant: ts.Node; params: string[]; reachOf: ReachOf };
/** The inputs for the nullish seams of a function, and the functions that reach the machine. */
export type NullishSeamsInput = FunctionSeamScope & { node: FunctionLike; machine: Set<string> };
/** The inputs for one node of a function's body that may be a nullish seam. */
export type NullishDeclarationInput = FunctionSeamScope & { descendant: ts.Node; params: (string | null)[]; machine: Set<string> };
