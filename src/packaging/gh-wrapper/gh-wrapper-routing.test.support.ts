/** What `gh-wrapper-routing.test.ts` and `gh-wrapper-routing.e2e.test.ts` both use. */
import "../host-units-project.ts";

import { leadsListText } from "../../host-units/shipped-unit-texts-and-declarations.ts";

/** The leads list as it installs, rendered from the host declaration's `gh.leadsWorkspaces`. */
export const LEADS_LIST_TEXT = leadsListText();
