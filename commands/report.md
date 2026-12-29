---
description: "Reports: a local page to review a list of requests with whoever asked for them — each item is the task, its related capture and the check against the code, with questions answered on the page. Subcommands: init, check, build, serve, shot, answers, list, path."
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/cli/tandem-report *)
---
Running tandem-report:

!`"${CLAUDE_PLUGIN_ROOT}/cli/tandem-report" $ARGUMENTS`

`init <name>` creates the report's folder · `check <report>` validates it and says what each item still
lacks · `build <report>` writes the pages · `serve <report> [--port <n>]` serves them on 127.0.0.1 and
rebuilds when the data changes (run it in the background) · `shot <report> <id> <image> [--after]` files
a capture · `answers <report>` prints what was answered on the page · `messages <report> [--wait]` prints
the notes written on the page for the working agents · `message <report> <id> --status delivered|done
[--reply <text>]` marks one · `mark-script` prints the path of the script that marks a screen (red box
and text) before its capture.

What a report is and how to write one: the `tandem:report` skill.
