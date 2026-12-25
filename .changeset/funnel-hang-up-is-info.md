---
"atomaut": patch
---

Monitoring: a tailnet peer that hangs up before its TLS handshake, as Tailscale's own Funnel entry points do all day, is no longer counted as an error of `tailscaled.service`. Every other failed handshake still is.
