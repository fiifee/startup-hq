# Using spare Codex capacity on the team's work

Same queue as for Claude (see [../claude-code/README.md](../claude-code/README.md)).
Not yet tried against a real Codex install.

In `~/.codex/config.toml`:

```toml
# Reports how much of your limit is left, after each turn. Uses a token whose AI name is "Usage".
notify = ["python3", "/path/to/startup-hq/agent/claude-code/usage-statusline.py", "--codex"]

[mcp_servers.startup-hq]
url = "https://<your-app>/api/mcp"
bearer_token_env_var = "STARTUP_HQ_MCP_TOKEN"

# Keeps the tokens out of the commands Codex runs. Check it on your install.
[shell_environment_policy]
exclude = ["STARTUP_HQ_MCP_TOKEN"]
```

In your shell profile: `STARTUP_HQ_URL` (your app), `STARTUP_HQ_TOKEN` (the token with AI name "Usage") and
`STARTUP_HQ_MCP_TOKEN` (a second token, named "ChatGPT", which is what does the work).
`STARTUP_HQ_PLAN` is `pro`, `max` or `ultra`: pick the one closest in size to your plan
(ChatGPT Plus is about `pro`).

Then say **"find what needs tokens"**. The rules in
[the Claude skill](../claude-code/skills/spare-tokens/SKILL.md) are sent by the queue itself, so
there is nothing else to install.
