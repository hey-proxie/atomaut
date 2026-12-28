/**
 * rstest setupFile and `node --import` preload: no test file loads with the machine's live host in its environment (HEY-74; `test-host.ts` says why)
 *
 * A SEPARATE FILE FROM `test-host.ts` BECAUSE A SETUP FILE'S WORK HAPPENS ON IMPORT, and `test-host.test.ts` imports the library.
 *
 * Under rstest the globalSetup has laid the fixture already and this does nothing more. Under `node --import ./src/test-host/test-host-setup.ts --test <file>`
 * there is no globalSetup, so this lays it.
 *
 * IT LOADS THE RUN'S `gh` GUARD TOO (HEY-178, `test-run-gh-setup.ts`): every entry that loads this file has the guard, and the config lists this file first.
 */
import "./test-run-gh-setup.ts";

import { preloadTestHost } from "./test-host.ts";

await preloadTestHost();
