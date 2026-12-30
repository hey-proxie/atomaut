import type * as typescript from "typescript";
import type { Node, SourceFile } from "typescript";

/** The parsed module and the names reached in it, from which the bodies that cannot run are blanked. */
export type UnkeptBlankRequest = { ts: typeof typescript; source: SourceFile; codeOnly: string; kept: Set<string>; };

/** The state a walk over one parsed module keeps while it finds the bodies that cannot run. */
export type UnkeptScan = { ts: typeof typescript; source: SourceFile; kept: Set<string>; bodies: [number, number][]; };

/** A node that may carry a body, as a function or method does. */
export type NodeWithBody = { body?: Node };
