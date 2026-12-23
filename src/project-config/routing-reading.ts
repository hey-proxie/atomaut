// @ts-check
/**
 * The `routing` block of a declaration: the routes a project's engineers can be started on, the question the router asks, and the thresholds and guidance that decide among them.
 * It reads only the field-reads module, so the router can import the route names from `project-config.ts` without a cycle.
 */

import { ProjectDeclarationRefusal, describe, isObject, requiredField, requiredString } from "./declaration-field-reads.ts";

/**
 * #4904: THE ENGINEER ROUTES, cheapest first, as `<model>/<effort>`. The ROUTER (`engineer-route.ts`) owns what each one starts; this list is what a declaration may NAME, so a typo is
 * refused at load rather than found as a route nothing can build. It lives here because the reader is a leaf and the router imports it, never the other way.
 */
export const ROUTES = Object.freeze(["haiku/high", "sonnet/medium", "sonnet/high"] as const);
export type RouteName = (typeof ROUTES)[number];
/** The two routes the deterministic fallback (the Region's file count) can take. A declaration that leaves either out has a fallback that cannot be taken, and is refused. */
export const FALLBACK_ROUTES: readonly RouteName[] = Object.freeze(["sonnet/medium", "sonnet/high"]);
/** What the router tells the provider about one route (TypeSafe's Choice option: `what`, `not_for`, signals and examples). Strings only: the router adds the structure. */
export type RouteGuidance = { what: string, signals: string[], notFor: string, examples: string[] };
/** `choice` asks the provider ONE question whose options are the routes; `traits` asks the four questions and composes them (today's rule). */
export type RoutingQuestion = "choice" | "traits";
export type RoutingDeclaration = {
  question: RoutingQuestion,
  routes: RouteName[],
  /** Guidance this project WRITES for a route; a route with none uses the router's own. */
  guidance: Partial<Record<RouteName, RouteGuidance>>,
  /** A pick CHEAPER than the fallback stands at this probability or more... */
  cheaperMinP: number,
  /** ...and one DEARER than the fallback needs this one. A cheap pick is the cheaper one to be wrong about, because a wrong Haiku start moves up one rung (#4630). */
  dearerMinP: number,
  /** The P a Sonnet pick must reach to veto Haiku on a Tests-first row (a11ign#5110). Read between 0.5 and 0.99: under 0.5 the veto is the default, and above 0.99 it is one in name only. */
  sonnetVetoMinP: number,
};
/** What an ABSENT `routing` block reads as (#4904): every route, the four questions composed by hand thresholds, and the chairman's two acceptance thresholds for when `choice` is set. */
export const ABSENT_ROUTING: Readonly<RoutingDeclaration> = Object.freeze({ question: "traits", routes: [...ROUTES], guidance: {}, cheaperMinP: 0.5, dearerMinP: 0.7, sonnetVetoMinP: 0.7 });

const ROUTING_KEYS = ["question", "routes", "guidance", "cheaperMinP", "dearerMinP", "sonnetVetoMinP"];
const isRoute = (value: unknown): value is RouteName => typeof value === "string" && (ROUTES as readonly string[]).includes(value);

/**
 * #4904: HOW A NEW ENGINEER IS ROUTED, the optional `routing` block. ABSENT reads as {@link ABSENT_ROUTING}: today's three routes and today's four questions, so a project that never
 * names it routes exactly as before. This is NOT the defaulting `PROJECT_DECLARATION` refuses: it adds no value of any project's identity, it names the router's own behaviour, and
 * the route never reaches a repository or a board. A PRESENT block is held to the rule of every other field: an unknown key (a mistyped threshold would otherwise be ignored in silence),
 * a route the router cannot start, a fallback it cannot take and a threshold that is not a probability are each REFUSED naming the field.
 * @param declaration the parsed declaration object
 * @param source what to call the declaration in a refusal
 */
export function readRouting(declaration: Record<string, unknown>, source: string): RoutingDeclaration {
  if (!Object.hasOwn(declaration, "routing")) return { ...ABSENT_ROUTING, routes: [...ABSENT_ROUTING.routes], guidance: {} };
  const block = declaration.routing;
  if (!isObject(block)) throw new ProjectDeclarationRefusal({ field: "routing", reason: `it must be an object, not ${describe(block)}`, source: source });
  const unknown = Object.keys(block).find((key) => !key.startsWith("_") && !ROUTING_KEYS.includes(key));
  if (unknown !== undefined) throw new ProjectDeclarationRefusal({ field: `routing.${unknown}`, reason: `it is not a key of the routing block (${ROUTING_KEYS.join(", ")})`, source: source });
  const question = block.question ?? ABSENT_ROUTING.question;
  if (question !== "choice" && question !== "traits") throw new ProjectDeclarationRefusal({ field: "routing.question", reason: `${JSON.stringify(question)} is not \`choice\` or \`traits\``, source: source });
  const routes = readRoutes(block, source);
  return { question, routes, guidance: readGuidance(block, routes, source), cheaperMinP: readThreshold(block, "cheaperMinP", source), dearerMinP: readThreshold(block, "dearerMinP", source), sonnetVetoMinP: readVetoThreshold(block, source) };
}

/**
 * The veto's bar is read only between 0.5 and 0.99: outside it the field names itself, so a typo cannot silently flip Haiku's default.
 * @param block the `routing` block as the declaration wrote it
 * @param source what to call the declaration in a refusal
 */
function readVetoThreshold(block: Record<string, unknown>, source: string): number {
  if (!Object.hasOwn(block, "sonnetVetoMinP")) return ABSENT_ROUTING.sonnetVetoMinP;
  const value = block.sonnetVetoMinP;
  const probabilityRefused = typeof value !== "number" || !(value >= 0.5 && value <= 0.99);
  if (probabilityRefused) throw new ProjectDeclarationRefusal({ field: "routing.sonnetVetoMinP", reason: `it must be a probability from 0.5 to 0.99, not ${JSON.stringify(value)}`, source: source });
  return value;
}

function readThreshold(block: Record<string, unknown>, name: "cheaperMinP" | "dearerMinP", source: string): number {
  if (!Object.hasOwn(block, name)) return ABSENT_ROUTING[name];
  const value = block[name];
  const probabilityRefused = typeof value !== "number" || !(value > 0 && value <= 1);
  if (probabilityRefused) throw new ProjectDeclarationRefusal({ field: `routing.${name}`, reason: `it must be a probability above 0 and at most 1, not ${JSON.stringify(value)}`, source: source });
  return value;
}

/**
 * The guidance a project writes, only for a route it configured: guidance for another is a typo or a route it removed, and is refused rather than ignored.
 * @param block the `routing` block as the declaration wrote it
 * @param routes the routes this declaration configures
 * @param source what to call the declaration in a refusal
 */
function readGuidance(block: Record<string, unknown>, routes: readonly RouteName[], source: string): Partial<Record<RouteName, RouteGuidance>> {
  if (!Object.hasOwn(block, "guidance")) return {};
  const guidance = block.guidance;
  if (!isObject(guidance)) throw new ProjectDeclarationRefusal({ field: "routing.guidance", reason: `it must be an object, not ${describe(guidance)}`, source: source });
  return Object.fromEntries(Object.entries(guidance).map(([name, entry]) => {
    const at = `routing.guidance.${name}`;
    if (!isRoute(name) || !routes.includes(name)) throw new ProjectDeclarationRefusal({ field: at, reason: `\`${name}\` is not a configured route`, source: source });
    return [name, readRouteGuidance(entry, at, source)];
  }));
}

function readRouteGuidance(entry: unknown, at: string, source: string): RouteGuidance {
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: source });
  const text = (name: "what" | "notFor"): string => {
    const value = requiredString({ holder: entry, name: name, path: `${at}.`, source: source });
    if (value === "") throw new ProjectDeclarationRefusal({ field: `${at}.${name}`, reason: "it is empty", source: source });
    return value;
  };
  const list = (name: "signals" | "examples"): string[] => nonEmptyStrings(requiredField({ holder: entry, name: name, path: `${at}.`, source: source }), `${at}.${name}`, source);
  return { what: text("what"), signals: list("signals"), notFor: text("notFor"), examples: list("examples") };
}

/**
 * A list of non-empty strings with at least one entry, or the refusal naming `field`.
 * @param value the value read from the declaration
 * @param field the path of the value, which a refusal names
 * @param source what to call the declaration in a refusal
 */
function nonEmptyStrings(value: unknown, field: string, source: string): string[] {
  const isMalformedList = !Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string" || entry === "");
  if (isMalformedList) {
    throw new ProjectDeclarationRefusal({ field: field, reason: "it must be a non-empty list of non-empty strings", source: source });
  }
  return value;
}

/**
 * The routes a declaration configures, in cost order. Each must be one the router can start, none twice, and both routes the fallback can take must be there.
 * @param block the `routing` block as the declaration wrote it
 * @param source what to call the declaration in a refusal
 */
function readRoutes(block: Record<string, unknown>, source: string): RouteName[] {
  if (!Object.hasOwn(block, "routes")) return [...ROUTES];
  const list = block.routes;
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusal({ field: "routing.routes", reason: `it must be a list, not ${describe(list)}`, source: source });
  list.forEach((entry, index) => {
    if (!isRoute(entry)) throw new ProjectDeclarationRefusal({ field: `routing.routes[${index}]`, reason: `${JSON.stringify(entry)} is not a route this router can start (${ROUTES.join(", ")})`, source: source });
    if (list.indexOf(entry) !== index) throw new ProjectDeclarationRefusal({ field: `routing.routes[${index}]`, reason: `\`${entry}\` is listed twice`, source: source });
  });
  const missing = FALLBACK_ROUTES.find((route) => !list.includes(route));
  if (missing !== undefined) throw new ProjectDeclarationRefusal({ field: "routing.routes", reason: `\`${missing}\` is not configured, and it is a route the fallback takes, so the fallback would be unreachable`, source: source });
  return ROUTES.filter((route) => list.includes(route));
}
