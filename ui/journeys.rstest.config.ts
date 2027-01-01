/**
 * The UI's own config for the journeys command: its JSON report, and only the tests the catalogue names. A page test file also captures its page into tracked files,
 * which a run of the journeys must leave as they are: a checkout it changed would prove nothing of its revision.
 */
import { fileURLToPath } from "node:url";

import { catalogueOf } from "../src/journeys/catalogue.ts";
import { JOURNEY_REPORT_ENV } from "../src/journeys/journey-environment.ts";
import { namePatternOf } from "../src/journeys/ui-tests.ts";
import { present } from "../src/lib/present.ts";
import suite from "./rstest.config.ts";

const journeys = catalogueOf(fileURLToPath(new URL("../", import.meta.url)));

const testNamePattern = namePatternOf(journeys);

export default { ...suite, testNamePattern, projects: suite.projects.map((project) => ({ ...project, testNamePattern })), reporters: [["json", { outputPath: present(process.env[JOURNEY_REPORT_ENV], `the report's file in ${JOURNEY_REPORT_ENV}`) }]] };
