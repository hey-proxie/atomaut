/** The refusal of a brief that sends the chairman to a worker's console. */
import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { briefLinePattern, plainLine } from "./brief-lines.ts";
import type { Walk } from "./steps.types.ts";

/**
 * **A BRIEF MAY NOT SEND THE CHAIRMAN TO A WORKER'S CONSOLE (a11ign/a11ign#4405; agent-org#1566).** The chairman's rule, 2026-10-16: no person presses
 * anything on a worker, the fleet is managed through Ansible. An `Ask:` or a `Steps:` item that names a worker AND one of these acts is refused, unless the
 * brief shows the Ansible route was run and how it failed. ONE LIST, so a new verb is one line with its own control (`requests-hand-act.test.ts`).
 * The false positive this accepts: an ask that names a worker and uses one of these words as a decision (`whether to restart worker 4`) is refused until
 * its Ansible line is there, which is the cheaper error than a brief that sends him to a console.
 */
const WORKER_NAME = /\bworker[ -]\d+\b/i;

const HAND_ACTS: RegExp[] = [
  /\bpress(?:es|ed|ing)?\b/i,
  /\bclick(?:s|ed|ing)?\b/i,
  /\brestart(?:s|ed|ing)?\b/i,
  /\bpower(?:s|ed|ing)?\s+(?:[\w-]+\s+){0,2}(?:on|off|up)\b/i,
  /\blog(?:s|ged)?\s+in\b/i,
  /\bat (?:the|its|a) console\b/i,
];

const ANSIBLE_LABEL = "Ansible tried";

/** The route is shown by a line naming the run (playbook, `-l` worker) and its failure: `Ansible tried: patch.yml -l a11y-worker-15, failed: <log path or comment url>` */
const ANSIBLE_FAILED = /^\S+\s+-l\s+\S*worker[ -]?\d+\S*\s*,\s*failed:\s*\S/i;

/** Returns why a brief that sends him to a worker's console is refused, or null. `body`: the whole comment; `walk`: the procedure, when the brief is one */
export function handActProblem(body: string, walk: Walk | null): string | null {
  const asked = [plainLine(briefLinePattern("Ask").exec(body)?.[1] ?? ""), ...(walk?.steps ?? []).map((step) => step.text)];
  const isSends = asked.some((text) => WORKER_NAME.test(text) && HAND_ACTS.some((act) => act.test(text)));
  if (!isSends || ANSIBLE_FAILED.test(briefLinePattern(ANSIBLE_LABEL).exec(body)?.[1] ?? "")) return null;
  return `alert not sent: the brief sends him to a worker by hand and shows no Ansible route. The fleet is managed through Ansible (${homeProjectDeclaration().tracker[0].repo}#4405), so no person presses anything on a worker: name the run and its failure on a line "${ANSIBLE_LABEL}: <playbook> -l <worker>, failed: <log path or comment url>", or file an Ansible row instead`;
}
