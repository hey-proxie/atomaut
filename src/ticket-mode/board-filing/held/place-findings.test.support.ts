// @ts-check
/**
 * Findings as workers wrote them, word for word, which the place rule is pinned on (HEY-628): the two the a11ign board filed twice for one fault (A11-1174 and A11-1176), and different faults in one file, from a host's `found-on-path.json` files.
 */
import type { Text } from "../descent/subject.types.ts";

/** HEY-255's: slack's printed install command. */
export const SLACK_COMMAND: Text = {
  "title": "The install command printed for slack is refused by the CLI for want of `run`",
  "description": "**What:** `atomaut plugin install slack` is always refused: `tickets.providers.publish.run` must be set, and it is the person's own instruction for the publish run (a dangerous key, so it also needs `--confirm`). The Plugins page and the CLI's `slack is not installed: run ...` sentence still print the short command.\n\n**Where:** `installCommandOf` in `src/plugins/manage.ts`; `plugins/slack/package.json` declares no `atInstall` for `run`.\n\n**Evidence:** `src/plugins/cli.test.ts` (\"install writes the plugin's block with enabled true and the settings given\") shows the bare command refused. Found by HEY-255, which fixed every other plugin's command and left this one out: the manifest has no value to suggest."
};

/** HEY-70's: the Settings page's switch back to telegram, in the files of {@link SLACK_COMMAND}. */
export const SWITCH_BACK: Text = {
  "title": "fix(plugins): the Settings page cannot switch messaging back to telegram from voice, because a switch gives no files",
  "description": "**What.** With `messaging.provider: \"voice\"`, the Settings page offers Install for `telegram`. The switch writes `provider` and `enabled`, drops the voice keys, and adds no `tokenFile` or `chairmanFile`, so the config reader refuses the write (`messaging.tokenFile: it must be a non-empty string`). The page shows a plugin's settings only once it is installed, so the two files cannot be given first.\n\n**Where.** `planInstallOrSwitch` and `planSwitch` in `src/plugins/manage.ts`; `installControls` in `src/plugins/health.ts`.\n\n**Evidence.** `plugin enable telegram` after `plugin enable voice` is refused with that message. The CLI way back works: `agent-org plugin install telegram --replace --set tokenFile=... --set chairmanFile=...` (tested in `src/plugins/cli.test.ts`, HEY-70). It became reachable with HEY-70, which adds the second messaging plugin.\n\n**Why not in HEY-70's pull request.** The fix is a form on the page that asks for settings before installing, which is a new design."
};

/** HEY-239's: telegram's printed install command, which quotes the message {@link SWITCH_BACK} quotes. */
export const TELEGRAM_COMMAND: Text = {
  "title": "doctor and plugin list print an install command for telegram that the CLI refuses",
  "description": "`atomaut plugin install telegram` (printed by `atomaut doctor` and `plugin list`, and as `installCommand` on the Plugins page) lacks `--set tokenFile=... --set chairmanFile=...` and, over voice, `--replace`, so the config reader refuses it (`messaging.tokenFile: it must be a non-empty string`). Where: `installCommand` in `src/plugins/health.ts`, doctor's messaging rows. Found while fixing HEY-239, whose plan lists this wording work as out of scope."
};

/** A11-1094's worker's: the wake-proof read. */
export const WAKE_PROOF_PATH: Text = {
  "title": "provision-role's wake-proof read names packages/control/src, a path the control machine's checkout does not have",
  "description": "`ansible/roles/worker/tasks/bespoke.yml`, task \"Read the wake-proof ledger that fleet:wake writes (#3227)\": it runs `import ... from './packages/control/src/fleet-wake.ts'` with `chdir: {{ playbook_dir }}/../../..`. On the control machine the playbook runs from control's own checkout (`/root/control/ansible`), so that path resolves to nothing. The task has `failed_when: false`, so the ledger reads as empty and every worker is reported `wake-armed, UNPROVEN`, with no failure. Seen by reading the code while listing which checkout files a play reads (A11-1094); not run against a box."
};

/** A11-1108's worker's: the fault of {@link WAKE_PROOF_PATH}, under another title. */
export const WAKE_PROOF_UNPROVEN: Text = {
  "title": "fix(control): provisioning reads the wake-proof ledger through a path that no longer exists, so every box is reported UNPROVEN",
  "description": "`ansible/roles/worker/tasks/bespoke.yml`, task \"Read the wake-proof ledger that fleet:wake writes (#3227)\", imports `./packages/control/src/fleet-wake.ts` with `chdir: \"{{ playbook_dir }}/../../..\"`. Since control became its own repository (`/root/control`, sources in `src/`) neither the directory nor the path exists. The task has `failed_when: false`, so the failure is silent and the ledger reads as empty.\n\nFound by reading the file while working on A11-1108; not run on a box."
};
