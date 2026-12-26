/**
 * Types of `herdr-scratch.ts` and its test: what a run says, what a test replaces, and the scratch machine it runs on.
 * @module
 */
import type { herdrStep } from "../onboard.ts";
import type { HerdrInstallDependencies } from "./herdr-install.types.ts";

/** What a run says: the exit code, the text for standard output, and, for a failure, the one line for standard error. */
export type ScratchResult = Readonly<{ code: 0 | 1 | 2; out: string; err?: string }>;

/** What a test replaces: the download the install reads the manifest and the binary with (the real one reaches herdr.dev and GitHub). */
export type ScratchSeams = Readonly<{ download?: HerdrInstallDependencies["download"] }>;

/** The scratch machine under `<dir>`: its home, its PATH and the program environment of a child run on it. */
export type Machine = Readonly<{ home: string; path: string; env: Readonly<{ PATH: string }> }>;

/** The deps of onboard's herdr step. */
export type StepDependencies = Parameters<typeof herdrStep>[0];

/** What a herdr step threw, as it was caught. */
export type StepThrow = Readonly<{ error: unknown }>;

/** The herdr program placed by an install: its path and the version it reports. */
export type InstalledHerdr = { path: string; version: string };

/** The pinned herdr's install into a scratch machine: it places the program and says where. */
export type HerdrInstall = () => Promise<InstalledHerdr>;

/** A piece of work run on a host, which answers later. */
export type HostRun<T> = () => Promise<T>;

/** What puts a host's variables back as they were before a run. */
export type Leave = () => void;
