/** The suite's own config, with the JSON report the journeys command reads. */
import suite from "../rstest/rstest.config.ts";
import { present } from "../../src/lib/present.ts";
import { REPORT_VARIABLE } from "../../src/journeys/variables.ts";

export default { ...suite, reporters: [["json", { outputPath: present(process.env[REPORT_VARIABLE], `the report's file in ${REPORT_VARIABLE}`) }]] };
