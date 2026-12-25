`primary:update` moves the primary checkout of the repository it is run in (found from git's common directory, so from a ticket run's linked worktree too), or the one `--repo=<name>` names in the host file's `clones` or `projects[].id`, and no longer needs `ATOMAUT_HOST`: `update-primary.ts` no longer imports `project-config.ts` when it loads (the `--drift` reading and the no-repository fallback import it on demand). A checkout whose root `package.json` declares no `build` script is moved and not built. The answer is `primaryToUpdate`, in the new `src/primary-to-update.ts` and re-exported from `src/update-primary.ts`.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/packaging/update-primary-repository.test.ts src/packaging/update-primary.test.ts src/packaging/primary-checkout-guard.test.ts
```

Mutation: restore the static `import { HOME_CHECKOUT } from "./project-config.ts"` in `src/update-primary.ts` and the two tests that run it with no `ATOMAUT_HOST` fail on the `ProjectDeclarationRefusal` it throws at load; make `primaryToUpdate` answer the host's primary and the control-only test fails on witness's moved HEAD.

Consumer-declaration: none -- no host file key or contract changes; `--repo` reads the `clones` and `projects` keys the host file already has.
