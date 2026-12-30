/** The code half of a plugin: what its entry module exports, the settings it is given and what its onboard steps answer. */
import type { MessagingPair } from "../contracts/messaging.types.ts";
import type { PluginDependencies } from "./dependencies.types.ts";
import type { PluginCheck } from "./doctor.types.ts";

/**
 * One step onboard runs for a plugin: a name, what it does in a sentence, and the run, which is given the block's settings as they stand (the earlier steps' settings applied) and
 * answers as {@link StepResult}. A step may log its own lines through `deps.log`; its `detail` is said last.
 */
export type OnboardStep = Readonly<{ name: string; explain: string; run(settings: PluginSettings, dependencies: OnboardStepDependencies): Promise<StepResult> }>;

/** What an onboard step is given besides the plugin's deps: the prompts and the machine's facts, and the flags onboard was started with that name this plugin's settings. */
export type OnboardStepDependencies = PluginDependencies & Readonly<{
  interactive: boolean;
  /** A profile answered onboard's questions, so only the secrets are asked (A11-145). */
  answered: boolean;
  ask: (question: string) => Promise<string>;
  /** Ask without echoing what is typed. */
  askSecret: (question: string) => Promise<string>;
  /** Writes a file, mode 600, creating its folder. */
  writeFile: (path: string, text: string) => void;
  platform: NodeJS.Platform;
  home: string;
  /** `<ATOMAUT_HOME>`: where onboard keeps what it writes for the machine. */
  agentOrgHome: string;
  /** The settings a person named on the command line for this plugin (`--linear-keychain`, `--linear-key-file`), by setting name; absent when none was named. */
  flags: PluginSettings;
}>;

/**
 * The code half: what a bundled plugin's entry module exports. `create` returns the concern's contract implementation. `keep` is optional: what `atomaut update` keeps true for the
 * plugin on this machine, each result said as it is (an empty `detail` says nothing, and `ok: false` is said as an error). It runs at every update, so it must be safe to repeat, and
 * must neither prompt nor throw (A11-160: the code host keeps its stacking extension present). `release` is optional too (A11-162): what the plugin must take off the machine before it stops
 * being the enabled plugin of its concern (the Tailscale exposure removes this board's entries from the tailnet). `atomaut plugin` calls it while the plugin is still enabled, before
 * the host file changes, on a switch to another plugin, on `disable` and on `uninstall`; `ok: false` refuses the change with `detail` as the reason, and nothing is written. It is
 * safe to repeat, and never prompts.
 */
export type PluginModule = Readonly<{
  /** Builds the implementation from the block's `settings` and the `dependencies` core gives. Throw a {@link FinalRefusal} when a restart of the process cannot mend the refusal (only a change to the host file or the machine can); any other throw is read as one a restart may mend (HEY-180). */
  create(settings: PluginSettings, dependencies: PluginDependencies): unknown;
  doctorChecks(settings: PluginSettings, dependencies: PluginDependencies): readonly PluginCheck[] | Promise<readonly PluginCheck[]>;
  onboardSteps: readonly OnboardStep[];
  keep?(settings: PluginSettings, dependencies: PluginDependencies): readonly StepResult[];
  release?(settings: PluginSettings, dependencies: PluginDependencies): StepResult;
  /** The inverse of `release` (A11-162), given `settings`, `dependencies` and `released` (what `release` answered), called when the change it was for is refused AFTER it ran: the plugin is put back on the machine, so the host file still naming it is true. */
  restore?(settings: PluginSettings, dependencies: PluginDependencies, released: StepResult): StepResult;
  /** A messaging plugin's own step of `messaging:pair` (messaging contract 1.1): the one-time code, and the chairman file written once it comes back right. */
  pair?: MessagingPair;
}>;

/** The value of a setting as the plugin is given it. A setting the host file does not hold is absent, and the plugin applies its default. */
export type PluginSettings = Readonly<Record<string, unknown>>;

/**
 * What a step answers: whether it passed, what to say, and the settings it wants in the plugin's block. A setting it returns REPLACES the block's value, and the step knows whether to
 * keep the one the block holds (it is given them); one it does not return, or returns `undefined`, is left as it is. An `ok: false` step is said and does not stop onboard.
 * `summary` (A11-222) is the step's own line in a person's words ("GitHub stacked pull requests ready"): onboard prints it as a ✓ or ✗ line, with `detail` beside it under `--verbose` when it passed and as the fix when it failed.
 * A step with no `summary` prints nothing when it passed, unless onboard is verbose; when it failed, its `detail` is the fix of the plugin's line.
 */
export type StepResult = Readonly<{ ok: boolean; detail: string; settings?: PluginSettings; summary?: string }>;
