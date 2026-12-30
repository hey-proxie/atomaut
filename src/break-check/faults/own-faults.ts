/** The worker's own faults, from the file `--faults` names: a JSON array of `{ name, path, old, new }`, `path` from the checkout's root and `old` found there exactly once. */
import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, normalize, relative, resolve, sep } from "node:path";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { gitIn } from "../git.ts";
import type { Fault } from "../index.types.ts";
import type { CheckoutFacts, OwnFault, Placing } from "../index/fault-making.types.ts";
import { parses } from "./faults.ts";

const FIELDS = ["name", "path", "old", "new"] as const;
const SCRIPT_SOURCE = /\.[cm]?[jt]sx?$/;
const PYTHON_SOURCE = /\.pyw?$/;
const PYTHON_PARSE = "import ast, sys\ntry:\n    ast.parse(sys.stdin.buffer.read())\nexcept (SyntaxError, ValueError):\n    sys.exit(3)\n";
const NOT_PARSED_EXIT = 3;
export const UNPARSED = "the faulty text does not parse";

/** The faults of the file text `source`, or one line for each wrong entry. `facts` says what is in the checkout. */
export async function ownFaultsOf(source: string, facts: CheckoutFacts): Promise<Fault[] | string> {
  const entries = attempt(() => JSON.parse(source) as unknown);
  if (!entries.ok || !Array.isArray(entries.value)) return "the faults file is not a JSON array of { name, path, old, new }";
  const checked = await Promise.all(entries.value.map((entry, at) => faultOfEntry(entry, at, facts)));
  const wrong = checked.filter((each) => typeof each === "string");
  return wrong.length > 0 ? wrong.join("\n") : (checked as Fault[]);
}

const isOwnFault = (entry: unknown): entry is OwnFault =>
  typeof entry === "object" && entry !== null && FIELDS.every((field) => typeof (entry as Record<string, unknown>)[field] === "string");

/** The fault of `entry`, numbered `at`, or the line that says what is wrong with it, by what `facts` says of the checkout. */
async function faultOfEntry(entry: unknown, at: number, facts: CheckoutFacts): Promise<Fault | string> {
  if (!isOwnFault(entry)) return `fault ${at + 1}: it is not the four texts name, path, old and new`;
  const who = entry.name === "" ? `fault ${at + 1}` : `fault "${entry.name}"`;
  const wrong = wrongTexts(entry);
  if (wrong !== null) return `${who}: ${wrong}`;
  const file = normalize(entry.path);
  const read = await facts.read(file);
  if ("why" in read) return `${who}: ${read.why}`;
  const found = occurrencesOf(read.text, entry.old);
  if (found.length !== 1) return `${who}: old occurs ${found.length} times in ${file}, and it must occur exactly once`;
  return placed({ ...entry, path: file }, { source: read.text, start: found[0], facts });
}

async function placed({ name, path, old, new: text }: OwnFault, { source, start, facts }: Placing): Promise<Fault> {
  const fault = { file: path, line: source.slice(0, start).split("\n").length, words: name, start, end: start + old.length, text };
  const faulty = `${source.slice(0, fault.start)}${text}${source.slice(fault.end)}`;
  const isBroken = (await facts.parses(path, source)) && !(await facts.parses(path, faulty));
  return isBroken ? { ...fault, unrunnable: UNPARSED } : fault;
}

/** What is wrong with the texts `name`, `path`, `old` and `new`, here `text`, of an entry alone, or null. */
function wrongTexts({ name, path, old, new: text }: OwnFault): string | null {
  if (name === "") return "its name is empty";
  if (old === "") return "old is empty";
  if (text === old) return "old and new are the same";
  const from = normalize(path);
  const isOutside = from === ".." || isAbsolute(path) || from.startsWith(`..${sep}`);
  return isOutside ? `${path} is outside the checkout` : null;
}

/** Where `part` starts in `text`, every place, one that overlaps another too. */
function occurrencesOf(text: string, part: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) found.push(at);
  return found;
}

/** The facts of the checkout at `root`. A file that many faults name is read, and asked of git, once. */
export function checkoutFacts(root: string): CheckoutFacts {
  const read = new Map<string, ReturnType<CheckoutFacts["read"]>>();
  return {
    read: (path) => {
      const known = read.get(path) ?? readOf(root, path);
      read.set(path, known);
      return known;
    },
    parses: parsesAs,
  };
}

/** The text of `path` in the checkout at `root`. A path through a link is refused: the copy's link may lead into the real tree. */
async function readOf(root: string, path: string): ReturnType<CheckoutFacts["read"]> {
  const found = await attemptAsync(async () => realpath(join(root, path)));
  if (!found.ok) return { why: `${path} is not there` };
  if (relative(await realpath(root), found.value) !== path) return { why: `${path} is a link, or lies behind one` };
  const ignored = await attemptAsync(() => gitIn(root, ["check-ignore", "--quiet", "--", path]));
  if (ignored.ok) return { why: `${path} is ignored by git, so it is in no copy` };
  const read = await attemptAsync(() => readFile(resolve(root, path), "utf8"));
  return read.ok ? { text: read.value } : { why: `${path} cannot be read` };
}

async function parsesAs(path: string, text: string): Promise<boolean> {
  if (SCRIPT_SOURCE.test(path)) return parses(path, text);
  return PYTHON_SOURCE.test(path) ? isParsedByPython(text) : true;
}

/** Whether `python3` can parse `text`, without running it; true where there is no `python3` to ask. */
const isParsedByPython = (text: string): Promise<boolean> => new Promise((done) => {
  const child = execFile("python3", ["-I", "-c", PYTHON_PARSE], (error) => done((error?.code as unknown) !== NOT_PARSED_EXIT));
  child.stdin?.on("error", () => done(true));
  child.stdin?.end(text);
});
