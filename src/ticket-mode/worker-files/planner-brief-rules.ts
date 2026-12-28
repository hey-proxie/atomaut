// @ts-check

/**
 * The planning brief's rules: what a planner does with a ticket that is only a parent, with a decision it must settle itself, and with the paths its plan files name.
 */

import { ESCALATION_RULE } from "../decisions/escalation.ts";

/**
 * What a planner does with a ticket that is only a parent: an epic whose work is all in the tickets under it is not work for one run, so its plan
 * says so and points the person at the children, rather than planning a run of its own (A11-24, an epic, was handed to a person on 2026-10-17).
 */
export const PARENT_ONLY_PLAN = "A ticket that is only a parent, an epic whose work is all in the tickets under it, gets no plan for a run of its own. Its plan says that it is only a parent, names the child tickets that hold its work, and suggests the person queues those children instead of a run on it.";

/**
 * What a planner does with a decision (A11-257, which replaced A11-134's rule that a product decision ends in a `QUESTION.md`). "The planner should have already planned anything out": it settles everything that is not on the escalation
 * list, taking the option it would have recommended, and writes each decision in the plan for the worker and the reviewer, which both treat the plan's decisions as binding. A screen's behaviour is settled the same way, under
 * `**Behaviour:** settled by the planner`; the plan check refuses a screen plan without it (`missingBehaviour`, `open-decisions.ts`).
 */
export const PLANNER_DECISIONS = `${ESCALATION_RULE}\n\nYou decide everything that is not on the list yourself, from the boards, the code, the ADRs and the ticket's Decisions, so that a worker finds it settled in the plan and has nothing to ask. Where you would have recommended an option, take it. That covers a product decision, a wording question, an open line in the ticket such as "decide whether ...", and a screen's behaviour: there is no behaviour grill to wait for. A \`QUESTION.md\` is written only for an item on the list, and starts with \`**Escalation:** <id>\`; the plan check refuses one that does not. A decision of the ticket's that your plan cannot follow is the \`contradicts\` item: stop with a \`QUESTION.md\` that starts \`**Escalation:** contradicts\`, rather than a plan with a \`Conflicts:\` bullet. The plan records its decisions in a \`## Key decisions\` section and in its \`## Decisions made without a person\` section, which a worker and a reviewer are bound by. Each bullet of the second starts with \`Technical:\` or \`Product:\` and gives its reason; a \`Product:\` bullet is no defect. When the work changes a screen and the ticket has no \`**Behaviour:** settled\` line, the plan carries the line \`**Behaviour:** settled by the planner\`, followed by each behaviour decision with its reason: what the person sees, what each control does, and what happens on an empty and a failed state. The board refuses the plan of a screen ticket without that line.`;

/**
 * What every plan says of the paths its work touches, in its one `## Paths` section: the board's overlap wait reads it (`overlap.ts`), and `pr:open`
 * reads it as the Region its pull request's diff is checked against (A11-125). The board holds back a ticket whose paths overlap a run in progress, so
 * the list must be complete. A plan in numbered steps also lists each step's own paths in its step section, which is all the board holds for a run on that step (A11-175).
 */
export const PATHS_RULE = "Each plan file ends with a `## Paths` section listing every file or directory its work will change, one bullet each, as `- \`<repo>:<path>\``: `<repo>` is one of the repository names above, and a path ending in `/` names a directory. That one section is what the board's overlap wait and `pr:open` both read, so list the narrowest paths that hold the work, and no more: each file the work changes, or a folder only this ticket writes into. Do not list `.acceptance/` or `.changeset/`: the board ignores them, and a pull request needs them whatever the plan says. A plan delivered in numbered steps, one pull request each, gives each step a `### Step <N> of <M>: <title>` section that ends with that step's own `- \`<repo>:<path>\`` bullets: the board holds only the current step's paths and its open pull requests' files, and gives a reviewer that step's section. `## Paths` still lists every path of every step, because a pull request that finishes the ticket is checked against it; a step's pull request is checked against that step's own paths.";
