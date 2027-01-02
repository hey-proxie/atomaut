---
"atomaut": patch
---

The ticket hook no longer lets a Bash command through unread when a script nested in brackets holds a stray `)`, as in an unclosed backtick or `(bash -c ');git push')`.
