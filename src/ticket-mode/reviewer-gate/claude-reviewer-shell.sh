#!/bin/bash
# One shell command of a Claude reviewer (HEY-397), run in a sandbox. Claude Code gives it the whole command as its one argument, through CLAUDE_CODE_SHELL_PREFIX.
# As a Codex reviewer's `workspace-write` sandbox: the disk is read-only, the review checkout and the temporary folders are written, and the network is on. The engines' logins, Claude's
# transcripts and config copies, `~/.ssh` (a key there may open this host from outside the sandbox), the tickets' state folder and the sockets that would run a command outside the sandbox (herdr, systemd, docker, lxd) are hidden. It fails closed: with no checkout named or no
# `bwrap`, it runs nothing.
set -eu

checkout="${ATOMAUT_REVIEW_CHECKOUT:-}"
if [ -z "$checkout" ] || [ ! -d "$checkout" ]; then
  echo "claude-reviewer-shell: ATOMAUT_REVIEW_CHECKOUT names no folder, so nothing is run" >&2
  exit 126
fi
if ! command -v bwrap >/dev/null 2>&1; then
  echo "claude-reviewer-shell: bwrap is not on PATH, so nothing is run" >&2
  exit 126
fi

unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN OPENAI_API_KEY

args=(--die-with-parent --unshare-pid --ro-bind / / --dev /dev --proc /proc --bind /tmp /tmp)
args+=(--tmpfs /run --ro-bind-try /run/systemd/resolve /run/systemd/resolve)

claude="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
for dir in "$claude/projects" "$claude/backups" "$HOME/.ssh" "$HOME/.config/herdr" /var/snap/lxd "${ATOMAUT_REVIEW_HIDDEN:-}"; do
  if [ -n "$dir" ] && [ -d "$dir" ]; then args+=(--tmpfs "$dir"); fi
done
for file in "$claude/.credentials.json"* "$claude/.claude.json"* "$HOME/.claude.json"* "${CODEX_HOME:-$HOME/.codex}/auth.json"; do
  if [ -f "$file" ]; then args+=(--ro-bind /dev/null "$file"); fi
done

if [ -n "${TMPDIR:-}" ] && [ -d "$TMPDIR" ]; then args+=(--bind "$TMPDIR" "$TMPDIR"); fi
# The reviewer's own memory folder (HEY-487). `--dev /dev` gave the sandbox an empty /dev/shm, so nothing else of the host's is there.
if [ -n "${ATOMAUT_MEMORY_FOLDER:-}" ] && [ -d "$ATOMAUT_MEMORY_FOLDER" ]; then args+=(--bind "$ATOMAUT_MEMORY_FOLDER" "$ATOMAUT_MEMORY_FOLDER"); fi
# `.git` stays read-only: the board runs git in the checkout outside this sandbox, and a `.git` a command had replaced could name a program for it to run.
args+=(--bind "$checkout" "$checkout" --ro-bind-try "$checkout/.git" "$checkout/.git")

# No input: a command that reads what nobody gives ends at once (HEY-430).
exec bwrap "${args[@]}" -- /bin/bash -c "$1" < /dev/null
