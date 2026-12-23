# Using spare Claude capacity on the team's work

Everyone runs their own Claude on their own plan. Startup HQ holds the queue and never sees a login.

## Say it when you want it

1. **Connect Claude Code** to Startup HQ:
   `claude mcp add --transport http startup-hq https://<your-app>/api/mcp`, then `/mcp` to sign in.
2. **Add the skill:** copy `skills/spare-tokens` into `~/.claude/skills/`.
3. Say **"find what needs tokens"**.

## Or leave it running

`spare-loop.py` looks for work every ten minutes (a plain web request, no tokens) and starts
Claude only for a task that fits what you have left, with the model the task names (quick is
Haiku, standard Sonnet, deep Opus). It reports your usage back by itself and waits out the reset
when you hit a limit.

Make a personal token in Startup HQ under Settings with the AI name **Claude loop** (such a token
can only work the queue, read tasks and the brief, and search), then:

```bash
export STARTUP_HQ_URL=https://<your-app> STARTUP_HQ_PLAN=max
read -rs STARTUP_HQ_MCP_TOKEN && export STARTUP_HQ_MCP_TOKEN   # paste the token
caffeinate -i python3 agent/claude-code/spare-loop.py          # keeps a Mac awake; Ctrl-C stops
```

A run may look things up on the web and report back, nothing else, and it gets none of your
settings or other environment variables. A run that does not hand in a result is not retried.

**Letting it change code is a different thing.** `--dir ~/code/project --allow Edit --allow Write`
lets it edit a checkout. As soon as you also allow a command that runs what was edited (tests, a
build, `git`), task text can run anything you can, read your files and take the token. Task text
can start outside the team (a pasted email, a chat message). Do that only in a container or a
separate user account that holds nothing else.

Anthropic's plan limits assume ordinary individual use. A loop that runs around the clock goes
beyond what that describes, so keep it to your own projects and stop it if Anthropic says so.

## Report your usage while you work yourself

Optional, and it makes the estimates fit you. Make a second token with the AI name **Usage**:
such a token can report usage and nothing else, which matters because commands your AI runs can
read it. Then in `~/.claude/settings.json`:

```json
{
  "env": { "STARTUP_HQ_URL": "https://<your-app>", "STARTUP_HQ_TOKEN": "<usage token>", "STARTUP_HQ_PLAN": "max" },
  "statusLine": { "type": "command", "command": "python3 /path/to/usage-statusline.py" }
}
```

Already have a status line? Put its command after the script's path and it still shows.
