---
"atomaut": patch
---

The Settings page can install Telegram, and switch the messaging back to it from voice (HEY-239). A manifest names a setting the install must be given (`atInstall`, with the value the page suggests), and the Install dialog asks for it: for Telegram, the files `tokenFile` and `chairmanFile`, filled with their usual places. `POST /api/plugins/action` takes them as `settings` for an install, and writes them with the provider, so the config reader accepts the change. A missing or blank file, a setting the plugin does not ask for, and settings with another action are refused before anything is written or released.
