// @ts-check
/**
 * The interview that writes a repository's guidance documents in its owner's own words. It invents nothing: a skipped question leaves no text, and a file that is there is only added to, after a yes.
 */
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Answered, Asked, Question, Write, Written } from "./guidance.types.ts";
import { DOCUMENTS } from "./guidance-text.ts";
import type { Interview } from "./interview.types.ts";

/** The questions that fill each document a brief takes. */
const QUESTIONS: Readonly<Record<(typeof DOCUMENTS)[number]["file"], readonly Question[]>> = {
  "design-principles.md": [
    { heading: "Tradeoffs", ask: "When two qualities pull apart, such as speed and care, which wins here?" },
    { heading: "Defaults", ask: "What should be done when a ticket does not say?" },
    { heading: "Prohibited outcomes", ask: "What must never happen?" },
  ],
  "project-goals.md": [{ heading: "Measurable priorities", ask: "What matters most, in terms that can be measured? Most important first." }],
  "empirical-research.md": [
    { heading: "Measured so far", ask: "What has already been measured here, and what did it show?" },
    { heading: "Evidence requirements", ask: "What evidence does a claim need before it is relied on?" },
  ],
};

const DOCUMENTS_ASKED: readonly Asked[] = DOCUMENTS.map(({ file, title }) => ({ file, title, questions: QUESTIONS[file] }));

/**
 * Asks every question, then writes what was answered into `.atomaut/` of the checkout. Nothing is written until the last question and the last yes or no, so a cancelled interview leaves no trace; nothing is committed.
 * @param interview the checkout, the prompts and where to say what was done
 */
export async function runInterview(interview: Interview): Promise<void> {
  await refuseLinkedFolder(interview.root);
  interview.say("One line per answer. Enter on an empty line goes on to the next question; every question can be skipped.");
  const planned = await plannedFrom(await answeredBy(interview.prompts), interview);
  for (const write of planned) await writeDocument(write, interview);
  interview.say(planned.length > 0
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

/** What is to be written for each of the `answered` documents, each addition confirmed through the `interview` before anything is written. */
async function plannedFrom(answered: readonly Answered[], interview: Interview): Promise<Write[]> {
  const planned = [];
  for (const each of answered) planned.push(await writeFor(each, interview));
  return planned.filter((write) => write !== null);
}

/**
 * The write the `sections` answered for one `document` call for: a new file of the `interview`'s checkout, or an addition to the one there once it is confirmed. A symbolic link is left alone.
 * @returns the write, or null when there is none
 */
async function writeFor({ document, sections }: Answered, interview: Interview): Promise<Write | null> {
  if (sections === "") return null;
  const name = `${GUIDANCE_FOLDER}/${document.file}`;
  const held = await attemptAsync(() => lstat(join(interview.root, name)));
  if (!held.ok) return { name, text: `# ${document.title}\n\n${sections}`, isNew: true };
  if (held.value.isFile()) return additionTo({ name, text: sections }, interview);
  interview.say(`${name} is not a plain file, so it is left as it is. Your answers for it:\n\n${sections}`);
  return null;
}

/** Shows through `say` the `text` that would go at the end of the file `name`, and plans it after a yes from `prompts`. */
async function additionTo({ name, text }: Written, { prompts, say }: Interview): Promise<Write | null> {
  say(`${name} is there already. Your answers would add this to its end:\n\n${text}`);
  const isWanted = await prompts.confirm({ message: `Add it to ${name}? The rest stays as it is.`, initial: false });
  return isWanted ? { name, text: `\n${text}`, isNew: false } : null;
}

/** Puts `text` in the file `name` of the checkout at `root`: with `isNew` it never replaces a file, and otherwise it is added after what is there. Says so through `say`. */
async function writeDocument({ name, text, isNew }: Write, { root, say }: Interview): Promise<void> {
  await mkdir(join(root, GUIDANCE_FOLDER), { recursive: true });
  await writeFile(join(root, name), text, { flag: isNew ? "wx" : "a" });
  say(`${isNew ? "Wrote" : "Added to"} ${name}`);
}

/** Refuses a `.atomaut` under `root` that is not a folder: a link would take the writes out of the checkout. */
async function refuseLinkedFolder(root: string): Promise<void> {
  const held = await attemptAsync(() => lstat(join(root, GUIDANCE_FOLDER)));
  if (held.ok && !held.value.isDirectory()) throw new Error(`${GUIDANCE_FOLDER} in ${root} is not a folder, so nothing is written there`);
}
