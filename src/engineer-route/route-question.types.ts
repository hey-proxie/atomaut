import type { RoutingDeclaration } from "../project/project-config.ts";

/** The options of `choose`: the routing block, a switch file for Haiku, and whether the API's shape is checked. */
export type ChooseOptions = { routing?: RoutingDeclaration; haikuSwitch?: string; validates?: boolean };

/** The request as the route question was sent, read for its `route` question's criteria. */
export type RouteQuestionRequest = { questions: { route: { criteria: object } } };

/** The request as it was sent, read for its questions by name. */
export type RecordedQuestions = { questions: Record<string, unknown> };

/** One option of the route question as it was sent: what it is, its signals, what it is not for, and its examples. */
export type SentRouteOption = { what: string; signals: string[]; not_for: string; examples: string[] };

/** The request as the route question was sent, with the `route` question's type, instructions and criteria. */
export type SentRouteQuestion = { questions: { route: { type: string; instructions: string; criteria: Record<string, SentRouteOption> } } };

/** A route as built by `routeQuestion`, read for its criteria by route name. */
export type CriteriaOf = { criteria: Record<string, unknown> };

/** A decision-log line read for its use. */
export type LoggedUse = { use?: string };

/** A decision-log line read for its row id. */
export type LoggedId = { id: string };
