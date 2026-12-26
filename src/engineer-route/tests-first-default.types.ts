import type { RoutingDeclaration } from "../project/project-config.ts";

/** The switches and routing block a tests-first choice is run under: the switch file's text, and the routing declaration when one is set. */
export type DefaultingOver = { switches?: string; routing?: RoutingDeclaration };
