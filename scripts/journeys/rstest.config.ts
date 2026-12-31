/** The suite's own config, with the JSON report the journeys command reads. */
import { JOURNEY_REPORT_ENV } from "../../src/journeys/journey-environment.ts";
import { present } from "../../src/lib/present.ts";
import suite from "../rstest/rstest.config.ts";

export default { ...suite, reporters: [["json", { outputPath: present(process.env[JOURNEY_REPORT_ENV], `the report's file in ${JOURNEY_REPORT_ENV}`) }]] };
