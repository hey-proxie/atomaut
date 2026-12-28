/**
 * rstest setupFile: a unit test file is answered the lists of the tree the run already read (`tree-listing.ts`), and a `*.e2e.test.ts` file asks git.
 * IT LOADS NO PRODUCT MODULE BUT THE LEAF the readers ask, so a test file still chooses its `ATOMAUT_HOST` before the project is resolved.
 * A test's own stand-in (`standInTrackedListing`, `standInRootListing`) replaces the reader that asks the record, so it wins.
 */
import { expect } from "@rstest/core";

import { answerListingsFrom } from "../region-paths/recorded-listings.ts";
import { RUN_ROOT_ENV } from "./private-temporary.ts";
import { isEndToEnd } from "./test-spawn-limit.ts";
import { recordIn } from "./tree-listing.ts";

const { testPath } = expect.getState();
answerListingsFrom(testPath && !isEndToEnd(testPath) ? recordIn(process.env[RUN_ROOT_ENV]) : undefined);
