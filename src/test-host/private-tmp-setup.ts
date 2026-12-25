/* eslint-disable-line unicorn/name-replacements -- the file name is kept: its path is stored in spawn-limits.baseline.json and the rstest config, so it changes in one step with them */
/**
 * A SEPARATE FILE FROM `private-tmp.ts` BECAUSE A SETUP FILE'S WORK HAPPENS ON IMPORT: folding this into the library would make `private-tmp.test.ts`'s own import re-point its TMPDIR.
 * `process.cwd()` IS THE PROJECT ROOT HERE, not the config's `root`: the directory is only a label in the report, so a run started one level up is still unambiguous.
 */
import { expect } from "@rstest/core";
import { RUN_ROOT_ENV, makeFileDirectory } from "./private-tmp.ts";

const { testPath } = expect.getState();
if (!testPath) throw new Error("private-tmp-setup: rstest gave this setup file no test path, so the file cannot be given its own TMPDIR");

process.env.TMPDIR = await makeFileDirectory({ runRoot: process.env[RUN_ROOT_ENV], testPath, projectRoot: process.cwd() });
