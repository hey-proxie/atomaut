/** What the person is told of their key: where it is kept, the command that stores it, and what the check found. */

import type { OnboardStepDependencies, StepResult } from "../../../src/plugins/manifest/module.types.ts";
import type { KeySource } from "../index.types.ts";
import { placeOf } from "../key.ts";
import type { AnsweredVerdict, Verdict } from "../onboard.types.ts";

/**
 * `path` with the home folder as `~`, as a person writes it.
 * @param path the file path to show
 * @param home the person's home folder, which is shown as `~`
 */
const shown = (path: string, home: string): string => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/**
 * The step's answer for the key already stored: {@link connected}, or the fix when Linear refuses it.
 * @param verdict what Linear said of the stored key
 * @param source where the key is kept
 */
export function storedKey(verdict: Verdict, source: KeySource): StepResult {
  if (verdict.kind !== "rejected") return connected(verdict, source, "found");
  return { ok: false, detail: `Linear did not accept the key in ${placeOf(source)}: ${verdict.reason}. Replace it: ${storeCommand(source)}, then run \`atomaut doctor\`.` };
}

/**
 * The step's answer for a key Linear did not refuse: whose it is as a ✓ line, or, when Linear could not be asked, that it was `held` but not checked, as a ✗ line with the command that checks it later.
 * @param verdict what Linear said of the key, and whose it is
 * @param source where the key is kept
 * @param held whether the key was just stored or was found already there
 */
export function connected(verdict: AnsweredVerdict, source: KeySource, held: "stored" | "found"): StepResult {
  const place = `the Linear key is readable from ${placeOf(source)}`;
  if (verdict.kind === "accepted") return { ok: true, detail: place, summary: `Linear key works: signed in as ${verdict.name}` };
  return { ok: false, detail: "Run `atomaut doctor` once you are online.", summary: `Linear key ${held} but not checked: ${verdict.reason}` };
}

/**
 * The command that stores a Linear key, for a person to run by hand.
 * @param source where the key is kept
 */
function storeCommand(source: KeySource): string {
  return "keychain" in source ? `security add-generic-password -U -a "$USER" -s ${source.keychain} -w` : `write it to ${source.path} with mode 600`;
}

/**
 * The step's answer when no key could be got: where it would go, and the command that puts one there.
 * @param source where the key should be kept
 */
export const notConnected = (source: KeySource): StepResult => ({ ok: false, detail: missingLine(source) });

/**
 * The command that stores a Linear key the machine cannot read yet, said with where it goes.
 * @param source where the key should be kept
 */
export function missingLine(source: KeySource): string {
  const store = "keychain" in source ? `Store one with: ${storeCommand(source).replace(" -U", "")}` : `Write it to ${source.path} with mode 600`;
  return `NO LINEAR KEY is readable from ${placeOf(source)}. ${store}, then run \`atomaut doctor\`.`;
}

/**
 * What the person is told before the key is asked for: where it will be kept, and where to create one.
 * @param source where the key is kept
 * @param dependencies the step's dependencies, for the person's home folder
 */
export function introduction(source: KeySource, dependencies: OnboardStepDependencies): string[] {
  const where = "keychain" in source ? "the macOS Keychain" : `a private file, ${shown(source.path, dependencies.home)}, readable only by you`;
  return ["Connect to Linear", `atomaut keeps your Linear key in ${where}.`,
    "Create a personal API key at Linear → Settings → Security & access → Personal API keys, with Read and Write access."];
}
