/** The five things the audit can say of a written rule. */
export type RuleClass = "enforced" | "partially enforced" | "judgment-based" | "unenforced" | "uncertain";

/** A sentence of an instruction file that gives an order, at the line its list item or paragraph starts. */
export type Rule = Readonly<{ source: string; line: number; text: string }>;

/** A lint rule that reports `sample` as an error in `file`, run by `command` in the CI job `job`. */
export type LintEnforcer = Readonly<{ kind: "lint"; rule: string; file: string; sample: string; job: string; command: string }>;
/** The test titled `title` in `file`, run by the CI job `job`. */
export type TestEnforcer = Readonly<{ kind: "test"; file: string; title: string; job: string }>;
/** The step of the CI job `job` that runs `command`. */
export type CiJobEnforcer = Readonly<{ kind: "ci-job"; job: string; command: string }>;
/** A ticket run's hook, which refuses `command`. */
export type HookEnforcer = Readonly<{ kind: "hook"; command: string }>;
/** `pr:open create`, which refuses these arguments with an empty body. */
export type PrOpenEnforcer = Readonly<{ kind: "pr-open"; command: string }>;
/** A rule no check can decide, one known to have no check, one only `break-check` looks at, or one whose check the audit cannot try. */
export type NoEnforcer = Readonly<{ kind: "judgment" | "none" | "break-check" | "unverifiable"; reason?: string }>;

export type Enforcer = LintEnforcer | TestEnforcer | CiJobEnforcer | HookEnforcer | PrOpenEnforcer | NoEnforcer;

/** One line of the register: a rule's own words and what is said to enforce them. `part` says which part of the rule that is, when it is not the whole of it. */
export type Entry = Readonly<{ id: string; source: string; quote: string; enforcer: Enforcer; part?: string }>;

/** The workflow and the job in it that a pull request must pass. */
export type RequiredCheck = Readonly<{ workflow: string; job: string }>;

/** The module that renders the briefs a repository generates, and the folder of the files that write them. */
export type BriefDeclaration = Readonly<{ renderer: string; writtenIn: string }>;

export type Register = Readonly<{ requiredCheck?: RequiredCheck; briefs?: BriefDeclaration; entries: readonly Entry[] }>;

/**
 * What a check of an enforcer found. `blocks` stops a pull request (`limit` says when it does so only in part), `advises` looks and stops nothing, `unverified` could not be shown either way.
 */
export type Finding =
  | Readonly<{ state: "blocks"; cites: string; runs: string; limit?: string }>
  | Readonly<{ state: "advises" | "unverified"; why: string }>;

/** A rule with its class. `cites` and `runs` name a verified enforcer and where it runs; `note` says why the class is not `enforced`. */
export type Verdict = Readonly<{ rule: Rule; class: RuleClass; id?: string; cites?: string; runs?: string; note?: string }>;

export type Audit = Readonly<{ root: string; requiredCheck: RequiredCheck | null; hasRegister: boolean; verdicts: readonly Verdict[] }>;
