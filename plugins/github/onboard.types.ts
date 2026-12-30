import type { ExecOptions, OnboardStep } from "../../src/plugins/manifest.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import type { Account, StackExtension } from "./stack/stack-extension.types.ts";

/** The App a profile names for the reviewer: its slug and the ids GitHub issued. Onboard hands it over as the `reviewerApp` flag. */
export type ReviewerApp = Readonly<{ slug: string; appId: number; installationId: number }>;

/** What copying a reviewer App's key needs: the App, the answer to where its key is, the settings and the seams. */
export type KeyCopy = Readonly<{ app: ReviewerApp; answer: string; settings: PluginSettings; dependencies: Parameters<OnboardStep["run"]>[1] }>;

/** The account a worker's stack extension is ensured on, with the extension it has. */
export type EnsuredAccount = { stack: StackExtension; account: Account };

/** The options of a fake `gh` machine: whether the extension is listed before any install runs. */
export type MachineOptions = { listedAtFirst?: boolean };

/** One command a fake machine was asked to run, with the environment it ran with. */
export type RecordedCommand = { command: string; env: ExecOptions["env"] };

/** The part of an identity entry that holds the path of a key. */
export type KeyPathEntry = { keyPath: string };
