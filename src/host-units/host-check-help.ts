/** The help of `host:check` and `host:install`, which are one program. It imports nothing, so it prints where there is no project and reads nothing of the host. */
export const HOST_CHECK_HELP = `atomaut host:check [--json] [--fix [--dry-run]]
atomaut host:install [--allow-no-apps] [--unattended]

host:check compares what this tool ships for the host (units, the gh wrapper, the launcher) with what is installed.

  --json           print the findings as one line of JSON. It is not read-only: it rewrites the installed gh wrapper when its
                   App identity or programs are not what the host file declares, only when the host file's \`tool\` is the tool
                   that is running. It also records a silent App role in the failure ledger.
  --fix            run the repair each finding carries, then check again
  --dry-run        with --fix, say the repairs and run none
  --allow-no-apps  with host:install, write a gh wrapper that names no App, for a host that really dropped its Apps
  --unattended     with host:install, install without a person, as an update does
  --help           print this, and read and write nothing

The gh wrapper is written only when the host file's \`tool\`, with links resolved, is the tool that is running.
`;
