// @ts-check
/** Which POST routes answer in time (HEY-272), and what each is called in its "not yet" sentence. PURE. */
import { createHash } from "node:crypto";

/** A write as the keeper knows it. */
export type Write = Readonly<{
  /** Whether the board keeps it over a restart and tries it again until it ends. */
  kept: boolean;
  /** The tool and what it acts on, as the answer names it. */
  label: string;
  /** The tickets it names: writes that name the same one run one after another. */
  keys: readonly string[];
  /** Whether a second try must wait for the tracker's search to have caught up. */
  searched: boolean;
}>;

type Body = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const LABEL_TITLE_CHARS = 80;

/** A write of the ticket `key` made by `tool`, kept. */
const onTicket = (tool: string, key: string): Write => ({ kept: true, label: `${tool} ${key}`, keys: [key.toUpperCase()], searched: false });

/** A write named `label` that is only answered: it acts on another board, a pull request or the host file. */
const answeredOnly = (label: string): Write => ({ kept: false, label, keys: [], searched: false });

const TOOL_OF_VERB: Readonly<Record<string, string>> = { comment: "comment", state: "set_state", link: "link", unlink: "unlink" };

/** The filing of `body`: kept when it is this board's to file. */
function filing(body: Body): Write {
  const label = `file_ticket "${textOf(body.title).slice(0, LABEL_TITLE_CHARS)}"`;
  return typeof body.repo === "string" ? answeredOnly(label) : { kept: true, label, keys: [], searched: true };
}

/** The queueing of `body`'s tickets. */
function queueing(body: Body): Write {
  const keys = (Array.isArray(body.keys) ? body.keys : []).map((key) => String(key).toUpperCase());
  return { kept: true, label: `queue ${keys.join(", ")}`, keys, searched: false };
}

/** The routes, by path. */
const ROUTES: readonly (readonly [RegExp, (match: RegExpExecArray, body: Body) => Write | null])[] = [
  [/^\/api\/queue$/, (_, body) => queueing(body)],
  [/^\/api\/queue\/([\w-]+)\/decision$/, ([, key]) => onTicket("add_decision", key)],
  [/^\/api\/tracker\/tickets$/, (_, body) => filing(body)],
  [/^\/api\/tracker\/([\w-]+)\/(comment|state|link|unlink)$/, ([, key, verb]) => onTicket(TOOL_OF_VERB[verb], key)],
  [/^\/api\/tracker\/([\w-]+)\/move$/, ([, key]) => answeredOnly(`move ${key}`)],
  [/^\/api\/pulls\/(close|arm|disarm)$/, ([, verb], body) => answeredOnly(`${verb === "close" ? "close_pr" : verb} ${textOf(body.pull)}`)],
  [/^\/api\/settings\/set$/, (_, body) => (body.confirm === true ? answeredOnly(`config ${textOf(body.key)}`) : null)],
];

/** The write a POST to `path` with `body` is, or null for a route that answers as it always has, as a setting's preview does. PURE. */
export function writeOf(path: string, body: Body): Write | null {
  for (const [pattern, of] of ROUTES) {
    const match = pattern.exec(path);
    if (match !== null) return of(match, body);
  }
  return null;
}

/** What makes two calls the same: the `path`, which names the route and the ticket, and the `body` without `confirm`. */
export function signatureOf(path: string, body: Body): string {
  const said = Object.fromEntries(Object.entries(body).filter(([name]) => name !== "confirm"));
  return createHash("sha256").update(JSON.stringify([path, ordered(said)])).digest("hex");
}

/** `value` with every object's keys in order. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([name, each]) => [name, ordered(each)]));
}
