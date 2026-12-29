/** A run of the UI config's own projects for `unfinished-files.e2e.test.ts`, each over one file that never ends and that no `include` of that config matches. */
import config from "../../../rstest.config.ts";

export default {
  ...config,
  /** One worker, so that one project's file is still waiting to start when the run is ended. */
  pool: { type: "forks" as const, maxWorkers: 1 },
  projects: config.projects.filter(({ name }) => name !== "pages").map((project) => ({ ...project, include: [`test/unfinished-files/fixture/${project.name}.fixture.ts`] })),
};
