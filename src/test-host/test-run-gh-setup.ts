/**
 * rstest setupFile and `node --import` preload: no test file loads without the run's `gh` guard (HEY-178; `test-run-gh.ts` says why)
 *
 * no-token: gh -- see `test-run-gh.ts`.
 *
 * A SEPARATE FILE FROM `test-run-gh.ts` BECAUSE A SETUP FILE'S WORK HAPPENS ON IMPORT, and `test-run-gh.test.ts` imports the library.
 *
 * Under rstest the globalSetup has laid the guard already, and this only drops the token variables. Under `node --import ./src/test-host/test-host-setup.ts --test <file>`
 * there is no globalSetup, so this lays it.
 */
import { preloadRunGh } from "./test-run-gh.ts";

preloadRunGh();
