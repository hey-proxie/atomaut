/**
 * Refuses a pull request whose diff adds no acceptance file, and writes that file from the body's own sections when the body carries them (ADR 0044).
 */
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { ACCEPTANCE_DIR, acceptanceFileForBranch, freeAcceptanceFile, isAcceptanceFile } from "../specs/acceptance-file.ts";
import type { AcceptanceFileSeams, AcceptanceRefusalInput, AcceptanceTarget } from "./acceptance-file-step.types.ts";
import { EXIT_NOTHING_SENT } from "./exit-codes.ts";
import { defaultGit, diffBaseOf, localDiffReading } from "./git-and-row-reads.ts";
import type { CommandRead } from "./index.types.ts";
import { flagAfter } from "./invocation-arguments.ts";

/**
 * ADR 0044: A PULL REQUEST ADDS ITS ACCEPTANCE FILE, AND `pr-open` IS WHERE THE AUTHOR LEARNS IT IS MISSING. CI reads the Acceptance from the file
 * the pull request adds under `.acceptance/`; a diff that adds none is refused there (the body is read only for Dependabot, agent-org#519, and
 * a `pr:open` author is never that), so it is refused here with the file's exact name. WHEN THE BODY ALREADY CARRIES AN `Acceptance:` it WRITES that file, because the file's grammar is the body's own:
 * the same parser reads either, so the text moves unchanged and nothing is re-derived. It does not commit: the file must be in the head
 * the reviewer reads, and committing for the author is a decision about their history. An unreadable diff is not accused (`checkBody` says
 * `UNCHECKED` for it), and `null` is "go on". OFF when no `write` is wired, which is every direct caller of `main` and none of the shipped CLI
 * (the entry block passes `writeAcceptanceFile`, as `regionStep` is placed): a test's `git` seam answers one list for every diff, and a refusal
 * inside `main` would have refused the forty tests that never named a file.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param deps the git reader, the file writer and the refusal printer
 * @param deps.git runs one git command
 * @param deps.write writes the acceptance file
 * @param deps.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function acceptanceFileStep(body: string, rest: string[], { git, write, err }: AcceptanceFileSeams): number | null {
  if (!write) return null;
  const diff = localDiffReading(rest, git);
  if (!diff.ok || (diff.added ?? []).some(isAcceptanceFile)) return null;
  const target = acceptanceTarget(rest, git);
  const isCarries = isBodyCarryingAcceptance(body);
  if (isCarries) write(target.path, body);
  err(acceptanceFileRefusal({ ...target, carries: isCarries }));
  return EXIT_NOTHING_SENT;
}

/**
 * The file this pull request's acceptance belongs in: the branch's own, or the first free suffix of it when the base already holds one.
 * @param rest the args handed to `gh pr <mode>`
 * @param git the seam that runs one git command, or the real one
 */
function acceptanceTarget(rest: string[], git: CommandRead | undefined): AcceptanceTarget {
  const branch = flagAfter(rest, "--head") ?? (git ?? defaultGit)(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const own = acceptanceFileForBranch(branch);
  const base = diffBaseOf(rest, git ?? defaultGit);
  const path = freeAcceptanceFile(branch, acceptanceFilesOnBase(base, git ?? defaultGit));
  return { own, base, path };
}

function isBodyCarryingAcceptance(body: string): boolean {
  const declared = extractAcceptanceSection(body).kind;
  return declared === "commands" || declared === "none";
}

/**
 * The refusal that names the acceptance file to create, or the one already written from the body.
 * @param deps the file this pull request takes, the base it is compared with, and whether the body carried the acceptance
 * @param deps.own the branch's own file
 * @param deps.base the ref the pull request's diff is taken against
 * @param deps.path the file the step writes or names
 * @param deps.carries whether the body carried its Acceptance section
 */
function acceptanceFileRefusal({ own, base, path, carries }: AcceptanceRefusalInput): string {
  const taken = path === own ? "" : `\`${own}\` is already on \`${base}\` from an earlier pull request of this branch; leave it as it is. `;
  return `pr-open: REFUSED -- the diff adds no file under ${ACCEPTANCE_DIR}, and CI reads the Acceptance from the file a pull request adds `
    + `(ADR 0044). ${carries ? `Wrote ${path} from the body's own sections; \`git add\` it, commit and push, then run pr-open again`
      : `Create ${path} with the \`Acceptance:\` section (and \`Refutation\`/\`Mutation\` if you have them), commit and push, then run pr-open again`}. `
    + `${taken}\`Closes\` stays in the body. Nothing was sent.\n`;
}

/**
 * The acceptance files the base already holds, read once from its tree. A capture under `.acceptance/captures/` is not one (`isAcceptanceFile`).
 * AN UNREADABLE BASE IS EMPTY, not a refusal: a git hiccup is not the author's to fix (the rule `localDiffReading` follows), and the step then
 * names the branch's own file as it always did.
 * @param base the ref the pull request's diff is taken against
 * @param git the seam that runs one git command
 */
function acceptanceFilesOnBase(base: string, git: CommandRead): Set<string> {
  try {
    return new Set(git(["ls-tree", "-r", "--name-only", "-z", base, "--", ACCEPTANCE_DIR]).split("\0").filter(isAcceptanceFile));
  } catch (error) {
    void error;
    return new Set();
  }
}
