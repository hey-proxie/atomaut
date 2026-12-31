// @ts-check
/**
 * Findings as workers wrote them, word for word, which the place rule is pinned on (HEY-628): different faults in one file, from a host's `found-on-path.json` files.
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
