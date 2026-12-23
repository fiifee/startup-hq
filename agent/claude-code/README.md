# Using spare Claude capacity on the team's work

Everyone runs their own Claude on their own plan. Startup HQ holds the queue and never sees a login.

1. **Connect Claude Code** to Startup HQ:
   `claude mcp add --transport http startup-hq https://<your-app>/api/mcp`, then `/mcp` to sign in.
2. **Add the skill:** copy `skills/spare-tokens` into `~/.claude/skills/`.
3. **Report your usage** (optional, but it makes the estimates fit you). Make a personal token in
   Startup HQ under Settings and give it the AI name **Usage**: such a token can report usage
   and nothing else, which matters because commands your AI runs can read it. Then in `~/.claude/settings.json`:

   ```json
   {
     "env": { "STARTUP_HQ_URL": "https://<your-app>", "STARTUP_HQ_TOKEN": "<token>", "STARTUP_HQ_PLAN": "max" },
     "statusLine": { "type": "command", "command": "python3 /path/to/usage-statusline.py" }
   }
   ```

   Already have a status line? Put its command after the script's path and it still shows.
   Claude Code gives these numbers to Pro, Max and Ultra subscribers, after the first reply.
4. Say **"find what needs tokens"**.

To have it happen by itself, give the same sentence to `/loop` or a desktop scheduled task. It
draws on your own limits like any other session, runs only with the permissions you allow, and
Anthropic's plans assume ordinary individual use, so keep it to your own work hours and projects.
