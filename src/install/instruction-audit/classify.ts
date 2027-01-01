/** The class of each rule: what the register says of it, as far as the repository's own files bear it out. */
import type { ESLint } from "eslint";

import type { Audit, Enforcer, Entry, Finding, NoEnforcer, Register, RequiredCheck, Rule, Verdict } from "./audit.types.ts";
import { gateFinding, readWorkflow } from "./ci-gate.ts";
import type { Classing, Instructions, Repository } from "./classify.types.ts";
import { blocksOf } from "./find-rules.ts";
import type { Block } from "./find-rules.types.ts";
import { firstLine } from "./first-line.ts";
import { lintFinding, loadEslint } from "./verify-lint.ts";
import { refusalFinding } from "./verify-refusal.ts";
import { testFinding } from "./verify-test.ts";

/** The command by which a job runs a suite whose files the audit can read. */
const SUITE_COMMAND = "rstest run";
const NO_GATE: Finding = { state: "unverified", why: "the register names no requiredCheck" };

/**
 * The audit of the rules found in the repository at `root` against its register.
 * @param root the repository's root
 * @param instructions the rules and texts of its instruction files
 * @param register its register, or null when it has none
 */
export async function classify(root: string, instructions: Instructions, register: Register | null): Promise<Audit> {
  const requiredCheck = register?.requiredCheck ?? null;
  const repository = repositoryAt(root, requiredCheck);
  const verdicts = await verdictsOf(repository, instructions, register?.entries ?? []);
  return { root, requiredCheck, hasRegister: register !== null, verdicts };
}

function repositoryAt(root: string, requiredCheck: RequiredCheck | null): Repository {
  let eslint: Promise<ESLint | null> | undefined;
  const workflow = requiredCheck === null ? null : readWorkflow(root, requiredCheck);
  return { root, requiredCheck, workflow, eslint: () => (eslint ??= loadEslint(root)) };
}

/**
 * One verdict for each rule and entry that meet, one for a rule no entry quotes, and one for each other entry: for words the finder takes for no order, or for a quote its source no longer holds.
 * @param repository the audited repository
 * @param instructions the rules found and the files' texts
 * @param instructions.rules the rules
 * @param instructions.texts each file's text, by its path
 * @param entries the register's entries
 */
async function verdictsOf(repository: Repository, { rules, texts }: Instructions, entries: readonly Entry[]): Promise<Verdict[]> {
  const isCurrent = (entry: Entry): boolean => proseBlock(texts, entry) !== undefined;
  const current = entries.filter(isCurrent);
  const unfound = current.filter((entry) => rules.every((rule) => !isQuoted(rule, entry))).map((entry) => quotedRule(texts, entry));
  const verdicts = await Promise.all([...rules, ...unfound].map((rule) => ruleVerdicts(repository, rule, current)));
  return [...verdicts.flat(), ...entries.filter((entry) => !isCurrent(entry)).map(staleVerdict)];
}

const flat = (text: string): string => text.replaceAll(/\s+/gv, " ").trim();
const isQuoted = (rule: Rule, entry: Entry): boolean => rule.source === entry.source && (flat(rule.text).includes(flat(entry.quote)) || flat(entry.quote).includes(flat(rule.text)));

/**
 * The rule an entry quotes where the finder found none, at the line its block starts.
 * @param texts each instruction file's text, by its path
 * @param entry an entry whose source still holds its quote
 * @param entry.source the file it quotes
 * @param entry.quote the words quoted
 */
function quotedRule(texts: ReadonlyMap<string, string>, entry: Entry): Rule {
  return { source: entry.source, line: proseBlock(texts, entry)?.line ?? 0, text: entry.quote };
}

/** The paragraph or list item of `texts` that holds the `quote` of an entry, in its `source`. One that only fenced code, a heading or a table still holds is gone as a rule. */
const proseBlock = (texts: ReadonlyMap<string, string>, { source, quote }: Entry): Block | undefined =>
  blocksOf(texts.get(source) ?? "").find(({ text }) => flat(text).includes(flat(quote)));

const staleVerdict = ({ id, source, quote }: Entry): Verdict => ({ rule: { source, line: 0, text: quote }, id, class: "uncertain", note: `stale: ${source} no longer holds this quote` });

async function ruleVerdicts(repository: Repository, rule: Rule, entries: readonly Entry[]): Promise<Verdict[]> {
  const matching = entries.filter((entry) => isQuoted(rule, entry));
  if (matching.length === 0) return [{ rule, class: "uncertain", note: "not in the register" }];
  return Promise.all(matching.map((entry) => verdictOf(repository, rule, entry)));
}

async function verdictOf(repository: Repository, rule: Rule, entry: Entry): Promise<Verdict> {
  const { id, enforcer } = entry;
  return { rule, id, ...(isUnchecked(enforcer) ? unchecked(enforcer) : classOf(await checkedFinding(repository, enforcer), partOf(rule, entry))) };
}

/**
 * What a check of the quoted words leaves of the rule: the entry's own `part`, else the sentence's other words when the quote is not the whole of it.
 * @param rule the rule found
 * @param entry the entry that quotes it
 * @param entry.quote the words quoted
 * @param entry.part what the entry says is held, when not all of the rule
 */
function partOf(rule: Rule, { quote, part }: Entry): string | undefined {
  return part ?? (words(quote).includes(words(rule.text)) ? undefined : `holds the quoted words only: "${quote}"`);
}

const words = (text: string): string => flat(text).replace(/\.$/v, "");

const isUnchecked = (enforcer: Enforcer): enforcer is NoEnforcer => ["judgment", "none", "break-check", "unverifiable"].includes(enforcer.kind);

/**
 * The class and note of a rule the entry says no check holds.
 * @param enforcer a judgment, a known gap, `break-check` or a check the audit cannot try
 * @param enforcer.kind which of the four
 * @param enforcer.reason why no check holds the rule
 */
function unchecked({ kind, reason }: NoEnforcer): Classing {
  if (kind === "break-check") return { class: "unenforced", note: "break-check is advice and blocks nothing" };
  if (kind === "unverifiable") return { class: "uncertain", note: reason ?? "a check is known that the audit cannot try" };
  if (kind === "none") return { class: "unenforced", note: reason ?? "no check is known" };
  return reason === undefined ? { class: "uncertain", note: "a judgment entry must say why no check can decide it" } : { class: "judgment-based", note: reason };
}

/**
 * The class and note a finding gives a rule, `part` being what the entry says the enforcer leaves of it.
 * @param finding what the check of the enforcer found
 * @param part which part of the rule is held, when not all of it
 */
function classOf(finding: Finding, part: string | undefined): Classing {
  if (finding.state !== "blocks") return { class: finding.state === "advises" ? "unenforced" : "uncertain", note: finding.why };
  const note = [part, finding.limit].filter(Boolean).join("; ");
  const { cites, runs } = finding;
  return note === "" ? { class: "enforced", cites, runs } : { class: "partially enforced", cites, runs, note };
}

/**
 * The finding of an enforcer, where an entry that lacks a field its kind needs is one entry unverified and not a stopped audit.
 * @param repository the audited repository
 * @param enforcer what the entry names
 */
async function checkedFinding(repository: Repository, enforcer: Exclude<Enforcer, NoEnforcer>): Promise<Finding> {
  try {
    return await findingFor(repository, enforcer);
  } catch (error) {
    return { state: "unverified", why: `the entry could not be checked: ${firstLine(error)}` };
  }
}

/**
 * What the repository says of an enforcer that a check can be made of.
 * @param repository the audited repository
 * @param enforcer what the entry names
 */
async function findingFor(repository: Repository, enforcer: Exclude<Enforcer, NoEnforcer>): Promise<Finding> {
  if (enforcer.kind === "hook" || enforcer.kind === "pr-open") return refusalFinding(enforcer);
  const { requiredCheck, workflow, root } = repository;
  if (requiredCheck === null) return NO_GATE;
  if (enforcer.kind === "ci-job") return gateFinding(workflow, requiredCheck, enforcer);
  if (enforcer.kind === "lint") return atGate(await lintFinding(root, await repository.eslint(), enforcer), gateFinding(workflow, requiredCheck, enforcer));
  if (enforcer.kind !== "test") return { state: "unverified", why: "the audit knows no enforcer of this kind" };
  return atGate(testFinding(root, workflow?.jobs?.[enforcer.job], enforcer), gateFinding(workflow, requiredCheck, { job: enforcer.job, command: SUITE_COMMAND }));
}

/**
 * A finding of the checker itself, stopped where the CI job that runs it lets a failure through, and placed where that job runs.
 * @param own what the lint rule or test does
 * @param gate what the job does with its failure
 */
function atGate(own: Finding, gate: Finding): Finding {
  if (own.state !== "blocks") return own;
  if (gate.state !== "blocks") return gate;
  const limit = [own.limit, gate.limit].filter(Boolean).join("; ");
  return { ...own, runs: gate.runs, ...(limit !== "" && { limit }) };
}
