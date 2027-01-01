// @ts-check
/**
 * The interview that writes a repository's guidance documents in its owner's own words. It invents nothing: a skipped question leaves no text, and a file that is there is only added to, after a yes.
 */
import { appendFile, lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Answered, Asked, Interview, Question, Written } from "./guidance.types.ts";

export const DOCUMENTS_ASKED: readonly Asked[] = [
  { file: "design-principles.md", title: "Design principles", questions: [
    { heading: "Tradeoffs", ask: "When two qualities pull apart, such as speed and care, which wins here?" },
    { heading: "Defaults", ask: "What should be done when a ticket does not say?" },
    { heading: "Prohibited outcomes", ask: "What must never happen?" },
  ] },
  { file: "project-goals.md", title: "Project goals", questions: [
    { heading: "Measurable priorities", ask: "What matters most, in terms that can be measured? Most important first." },
  ] },
  { file: "empirical-research.md", title: "Empirical research", questions: [
    { heading: "Measured so far", ask: "What has already been measured here, and what did it show?" },
    { heading: "Evidence requirements", ask: "What evidence does a claim need before it is relied on?" },
  ] },
];

/**
 * Asks every question, then writes what was answered into `.atomaut/` of the checkout. Nothing is written until the last question, so a cancelled interview leaves no trace; nothing is committed.
 * @param interview the checkout, the prompts and where to say what was done
 */
export async function runInterview(interview: Interview): Promise<void> {
  interview.say("One line per answer. Enter on an empty line goes on to the next question; every question can be skipped.");
  const written = [];
  const answered = await answeredBy(interview.prompts);
  for (const each of answered) written.push(await writeDocument(each, interview));
  interview.say(written.includes(true)
    ? "Nothing is committed: read the files, then commit and push them. Runs read them from origin's default branch."
    : "Nothing was written.");
}

/** Every document with what the person asked through `prompts` answered for it. */
async function answeredBy(prompts: Interview["prompts"]): Promise<Answered[]> {
  const answered = [];
  for (const document of DOCUMENTS_ASKED) answered.push({ document, sections: await sectionsFor(document.questions, prompts) });
  return answered;
}

/** The sections that the answers to `questions`, asked through `prompts`, make in markdown; a skipped question makes none. */
async function sectionsFor(questions: readonly Question[], prompts: Interview["prompts"]): Promise<string> {
  const sections = [];
  for (const question of questions) sections.push(sectionOf(question.heading, await answersTo(question, prompts)));
  return sections.filter((section) => section !== "").join("\n");
}

/** One section: the `heading` and a line for each of the `answers`, or nothing with none. PURE. */
function sectionOf(heading: string, answers: readonly string[]): string {
  if (answers.length === 0) return "";
  const lines = answers.map((answer) => `- ${answer}`).join("\n");
  return `## ${heading}\n\n${lines}\n`;
}

/** Each line answered to one question, its `heading` and what to `ask`, through `prompts` until an empty one. */
async function answersTo({ heading, ask }: Question, prompts: Interview["prompts"]): Promise<string[]> {
  const answers: string[] = [];
  let message = `${heading}: ${ask}`;
  for (let answer = await lineFrom(prompts, message); answer !== ""; answer = await lineFrom(prompts, message)) {
    answers.push(answer);
    message = `${heading}: another? (enter to go on)`;
  }
  return answers;
}

async function lineFrom(prompts: Interview["prompts"], message: string): Promise<string> {
  const line = await prompts.text({ message, initial: "" });
  return line.trim();
}

/**
 * Writes the `sections` answered for one `document`: a new file of the `interview`'s checkout, or an addition to the one there once it is confirmed. A symbolic link is left alone.
 * @returns whether anything was written
 */
async function writeDocument({ document, sections }: Answered, interview: Interview): Promise<boolean> {
  if (sections === "") return false;
  const name = `${GUIDANCE_FOLDER}/${document.file}`;
  const held = await attemptAsync(() => lstat(join(interview.root, name)));
  if (!held.ok) return createDocument({ name, text: `# ${document.title}\n\n${sections}` }, interview);
  if (held.value.isFile()) return addToDocument({ name, text: sections }, interview);
  interview.say(`${name} is not a plain file, so it is left as it is. Your answers for it:\n\n${sections}`);
  return false;
}

/** Writes `text` to the file `name` of the checkout at `root`, which is not there, and tells `say`. */
async function createDocument({ name, text }: Written, { root, say }: Interview): Promise<boolean> {
  await mkdir(join(root, GUIDANCE_FOLDER), { recursive: true });
  await writeFile(join(root, name), text, { flag: "wx" });
  say(`Wrote ${name}`);
  return true;
}

/** Shows through `say` the `text` that would go at the end of the file `name` of `root`, and adds it after a yes from `prompts`. */
async function addToDocument({ name, text }: Written, { root, prompts, say }: Interview): Promise<boolean> {
  say(`${name} is there already. Your answers would add this to its end:\n\n${text}`);
  const isWanted = await prompts.confirm({ message: `Add it to ${name}? The rest stays as it is.`, initial: false });
  if (!isWanted) return false;
  await appendFile(join(root, name), `\n${text}`);
  say(`Added to ${name}`);
  return true;
}
