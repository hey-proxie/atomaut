// @ts-check
/**
 * No step prompts: onboard installs and logs in to neither Codex nor its account.
 */
import type { OnboardStep,StepResult } from "../../src/plugins/manifest.types.ts";
import { codexPathIn, codexStatus, notLocated, whichCodex } from "./checks.ts";
import { ensureTrusted, hostRepositories } from "./codex-trust.ts";
import type { Ensured } from "./codex-trust.types.ts";

/**
 * What onboard says of one repository it asked Codex to trust.
 * @param root the repository's folder, as the host file names it
 * @param answer what Codex did when it was asked to trust the folder
 */
function trustLine(root: string, answer: Ensured): string {
  switch (answer.kind) {
    case "added": { return `Codex trusts ${root}: trusted now`;
    }
    case "present": { return answer.level === "trusted" ? `Codex trusts ${root}: done` : `Codex trusts ${root}: left as set (${answer.level})`;
    }
    case "not-host": { return `Codex was not told to trust ${root}: ${answer.reason}`;
    }
    case "refused": { return `Codex could not be told to trust ${root}: ${answer.reason}`;
    }
  }
}

/**
 * The codex step says what is left and answers ok: false while Codex is missing or logged out. A step that is not ok is said and does not stop onboard.
 */
export const ONBOARD_STEPS: readonly OnboardStep[] = [
  {
    name: "codex",
    explain: "Says what is left of Codex, which the atomic reviewer runs on: installed, and logged in. It installs and logs in to neither, and asks nothing.",
    async run(_settings, dependencies): Promise<StepResult> {
      const found = whichCodex(dependencies);
      const isInstalled = codexPathIn(found) !== null;
      if (found.status === null) return { ok: false, detail: `${notLocated("codex", "Codex")}: run \`atomaut onboard\` again` };
      const isLoggedIn = isInstalled && codexStatus(dependencies) === 0;
      const lines = [
        isInstalled ? "Codex is installed: done" : "install Codex, which the atomic reviewer runs on: `npm install -g @openai/codex`",
        isLoggedIn ? "Codex is logged in: done" : "log in to Codex: `codex login`, with the account the reviewer should use",
      ];
      return { ok: isLoggedIn, detail: lines.join("\n") };
    },
  },
  {
    name: "codex trust",
    explain: "Makes Codex trust every repository the host file names, so a review there does not stop on Codex's \"Trust this folder?\" dialog. It adds the entries that are missing, leaves the ones a person set, and asks nothing.",
    async run(_settings, dependencies): Promise<StepResult> {
      const seams = { env: { ...dependencies.env, HOME: dependencies.env.HOME ?? dependencies.home }, clones: dependencies.clones };
      const roots = hostRepositories(dependencies.clones);
      if (roots.length === 0) return { ok: true, detail: "the host file names no repositories, so Codex has none to trust" };
      const answers = roots.map((root) => ({ root, answer: ensureTrusted(root, seams) }));
      return { ok: answers.every(({ answer }) => answer.kind !== "refused"), detail: answers.map(({ root, answer }) => trustLine(root, answer)).join("\n") };
    },
  },
];
