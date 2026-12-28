#!/bin/sh
# The status line of a board's run (HEY-497). Claude Code gives it a JSON text on standard input. It keeps the newest text that holds the allowance in the file $1, at most once a minute, readable by its
# owner alone. It prints nothing and always succeeds. It takes the place of any status line the person's own settings name, in the board's runs alone.
target=$1
text=$(cat)
case $text in *'"rate_limits"'*) ;; *) exit 0 ;; esac
stamp=$target.at
now=$(date +%s)
last=$(cat "$stamp" 2>/dev/null)
case $last in '' | *[!0-9]*) last=0 ;; esac
[ "$((now - last))" -lt 60 ] && exit 0
umask 077
temporary=$target.$$.tmp
{ printf '%s\n' "$text" >"$temporary" && mv -f "$temporary" "$target" && printf '%s\n' "$now" >"$stamp"; } 2>/dev/null || rm -f "${temporary:?}"
exit 0
