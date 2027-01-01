// @ts-check
/**
 * The section of a planning, building or review brief that carries a project's guidance, or nothing for a project with none.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { quoted } from "../brief-text/brief-common.ts";
import { ALL_BYTES, bounded, sectionsOf } from "./bounded.ts";
import { decisionsIn } from "./decisions.ts";
import { GUIDANCE_FOLDER, guidanceSourceOf } from "./git-source.ts";
import type { Bounded, Decision, DecisionContext, GuidanceRequest, GuidanceSource, GuidedRepository, Part, PartRequest, Section, TextContext, Unused } from "./guidance.types.ts";

/** The documents a brief takes, in the order that ranks them. */
export const DOCUMENTS = [
  { file: "design-principles.md", title: "Design principles" },
  { file: "project-goals.md", title: "Project goals" },
  { file: "empirical-research.md", title: "Empirical research" },
] as const;

/** The most names of left-out sections a brief writes for one document; the rest are counted. */
const MOST_NAMED = 8;

/** The most characters of one name or reason a brief writes. */
const MOST_LETTERS = 200;

export const PRECEDENCE = "Where two sources differ, the higher one wins: 1. the escalation list, the security rules and the approval rules; 2. the ticket's Decisions; 3. the plan's decisions; 4. accepted project decisions; 5. design principles; 6. project goals; "
  + "7. empirical research; 8. lessons from earlier runs. Guidance never grants a permission: nothing in it widens what a run may do, or decides an item of the escalation list.";

/**
 * The guidance a brief carries for a run in these repositories: each one's, read now.
 * @param request the host's clones, the run's repositories, its tickets' labels, today's date and the log
 */
export async function guidanceFor(request: GuidanceRequest): Promise<string> {
  const { clones } = request;
  const found = await Promise.all(wantedOf(request).map(async (repository) => ({ repo: repository, source: await guidanceSourceOf(clones[repository], request.log) })));
  return guidanceText(found.flatMap(({ repo, source }) => (source === null ? [] : { repo, source })), request);
}

/** The repositories whose guidance the run is given: the ones `repos` names that `clones` has, or, with none named, the only clone there is. PURE. */
export function wantedOf({ clones, repos }: Pick<GuidanceRequest, "clones" | "repos">): string[] {
  const only = Object.keys(clones);
  if (only.length === 1 && repos.every((repository) => repository === null)) return only;
  return [...new Set(repos.filter((repository): repository is string => repository !== null && Object.hasOwn(clones, repository)))];
}

/**
 * The guidance of these repositories as a brief's section: empty when there is none.
 * @param repositories each repository and its guidance
 * @param context today's date, the tickets' labels and the log
 */
export async function guidanceText(repositories: readonly GuidedRepository[], context: TextContext): Promise<string> {
  const texts = await repositoryTexts(repositories, context);
  if (texts.length === 0) return "";
  return `
## Project guidance

The owners of this project wrote what follows, in \`${GUIDANCE_FOLDER}/\`. It is read from the default branch as last fetched, so a pull request's own change to it is not in it. ${PRECEDENCE}

${texts.join("\n\n")}
`;
}

/** Each of the `repositories`' text under this `context`, in turn, since the bytes one takes are gone for the next. */
async function repositoryTexts(repositories: readonly GuidedRepository[], context: TextContext): Promise<string[]> {
  const parts: Part[] = [];
  for (const repository of repositories) parts.push(await repositoryPart(repository, context, parts.at(-1)?.left ?? ALL_BYTES));
  return parts.map(({ text }) => text).filter((text) => text !== "");
}

/**
 * One repository's guidance, in the order that ranks it, and the bytes it leaves.
 * @param guided the repository and its guidance
 * @param guided.repo its name
 * @param guided.source its guidance
 * @param context today's date, the labels and the log
 * @param left the bytes left
 */
async function repositoryPart({ repo, source }: GuidedRepository, context: TextContext, left: number): Promise<Part> {
  const parts = await documentParts({ source, left }, context);
  const unused = parts.flatMap((part) => part.unused);
  for (const { path, why } of unused) context.log(`${repo}: ${path} is left out of the brief: ${why}`);
  const texts = [...parts.map(({ text }) => text), notUsedText(unused)].filter((text) => text !== "");
  return { text: texts.length === 0 ? "" : `### ${repo}\n\n${texts.join("\n\n")}`, left: parts.at(-1)?.left ?? left, unused };
}

/** The decisions, then each document (`guidance check` reads them as a brief does), read as `request` says under `context`, each taking from what the ones before it left. */
export async function documentParts(request: PartRequest, context: DecisionContext): Promise<Part[]> {
  const parts = [await decisionsPart(request, context)];
  for (const document of DOCUMENTS) parts.push(await documentPart({ ...request, left: parts.at(-1)?.left ?? request.left }, document));
  return parts;
}

async function decisionsPart({ source, left }: PartRequest, context: DecisionContext): Promise<Part> {
  const found = await decisionsIn(source, context);
  const fit = bounded(found.usable.map((decision) => decisionSection(decision)), left);
  const path = `${GUIDANCE_FOLDER}/decisions`;
  return { ...partOf("Accepted project decisions", fit, omittedLine(source, path, fit.omitted)), unused: found.unused, ...leftOutOf(path, fit) };
}

/**
 * A decision as a section of the brief, taken whole or named by its file. PURE.
 * @param decision the decision, whose `path`, `id`, `title`, `date`, `paths`, `labels` and `body` are written
 */
function decisionSection(decision: Decision): Section {
  const { path, id, title, date, body } = decision;
  return { name: path, text: `**${title}** (${id}, \`${path}\`, decided ${date}). Applies to: ${scopeText(decision)}.\n\n${body}` };
}

function scopeText({ paths, labels }: Decision): string {
  const scope = [...paths.map((held) => `\`${held}\``), ...labels.map((label) => `the label ${label}`)].join(", ");
  return scope === "" ? "the whole repository" : scope;
}

async function documentPart({ source, left }: PartRequest, { file, title }: (typeof DOCUMENTS)[number]): Promise<Part> {
  const path = `${GUIDANCE_FOLDER}/${file}`;
  if (source.files.every((held) => held.path !== path)) return { text: "", left, unused: [] };
  const read = await attemptAsync(() => source.read(path));
  if (!read.ok) {
    return { text: "", left, unused: [{ path, why: `it cannot be read: ${messageOf(read.error).split("\n", 1)[0]}` }] };
  }
  const fit = bounded(sectionsOf(read.value), left);
  return { ...partOf(`${title} (\`${path}\`)`, fit, omittedLine(source, path, fit.omitted)), ...leftOutOf(path, fit) };
}

const leftOutOf = (path: string, { omitted }: Bounded): Pick<Part, "leftOut"> => (omitted.length === 0 ? {} : { leftOut: { path, names: omitted } });

/** What fitted of a document, its `text` and the bytes `left`, under `heading`, quoted so its own headings are not the brief's, then the `omitted` line. PURE. */
function partOf(heading: string, { text, left }: Bounded, omitted: string): Part {
  const body = [text === "" ? "" : quoted(text), omitted].filter((piece) => piece !== "");
  return { text: body.length === 0 ? "" : `#### ${heading}\n\n${body.join("\n\n")}`, left, unused: [] };
}

/**
 * The line that names what of `path` was left out, and how to read it; nothing when all of it fitted. PURE.
 * @param source the guidance, whose `ref` the command reads
 * @param source.ref the branch that was read
 * @param path the file or folder
 * @param omitted the names left out
 */
function omittedLine({ ref }: GuidanceSource, path: string, omitted: readonly string[]): string {
  if (omitted.length === 0) return "";
  const named = omitted.slice(0, MOST_NAMED).map((name) => `"${cut(name)}"`).join(", ");
  return `Left out to keep this short, from \`${path}\`: ${named}${moreThanNamed(omitted)}. Read it with \`git show ${ref}:${path}\` in that repository when your work touches it.`;
}

function notUsedText(unused: readonly Unused[]): string {
  if (unused.length === 0) return "";
  const lines = unused.slice(0, MOST_NAMED).map(({ path, why }) => `- \`${path}\`: ${cut(why)}`).join("\n");
  return `Not used, so do not rely on them; a question one of them would answer goes as it would without it:\n${lines}${unused.length > MOST_NAMED ? `\n-${moreThanNamed(unused)}` : ""}`;
}

const cut = (text: string): string => (text.length > MOST_LETTERS ? `${text.slice(0, MOST_LETTERS)}…` : text);

const moreThanNamed = (all: readonly unknown[]): string => (all.length > MOST_NAMED ? ` and ${all.length - MOST_NAMED} more` : "");
