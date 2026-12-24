# A settings-only pnpm-workspace.yaml lists only the root

atomaut is a single-package repository, and ADR 0043 Decision 7's layout check keeps it free of a workspace that lists packages. pnpm 12 reads `minimumReleaseAgeExclude` only from `pnpm-workspace.yaml` (measured on 2026-12-19 on pnpm 12.29.0: `.npmrc` and `package.json`'s `pnpm` field are ignored), so the root keeps that file for settings, with `packages: ['.']`, plus a settings-only `ui/pnpm-workspace.yaml` that keeps `ui/` its own project under pnpm 10 and 12. The shape is forced from both sides: with no `packages:` list the toolchain's layout check refuses the file, and `packages: []` makes `@changesets/cli` (through `@manypkg/tools`) read a monorepo of no packages, so `changeset status` and `changeset version` fail. `src/project/layout-check.ts` wraps the toolchain's `checkLayoutTree` and leaves out a root workspace file that lists only the root (`.` or `./`), as that file is settings only and not `workspace-of-one`. Any other list is passed on as it is, so a workspace of one non-root package still fails. CI's `typecheck` job runs `node src/project/layout-check.ts`. The change is the owner's decision recorded in the HEY-208 ticket's Decisions (Owner, 2026-12-19).

## Considered options

- `.npmrc` or `package.json`'s `pnpm` field: no workspace file needed, but pnpm 12 ignores the exclude there.
- A workspace file with no `packages:` list: pnpm 10 and 12 and changesets accept it, but the toolchain's layout check throws on it (exit 2).
- `packages: []`: passes the layout check, and breaks changesets.
- Teach the toolchain's `layout-check` to accept the root-only list: needs a toolchain release and a bump that the release-age window would hold.
