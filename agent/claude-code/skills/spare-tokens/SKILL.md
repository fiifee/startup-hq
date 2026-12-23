---
name: spare-tokens
description: Use the user's spare AI capacity on their team's Startup HQ queue, or hand work to a teammate's AI. Use when they say "find what needs tokens", "use up my usage", "what can you work on for the team", "give this to X's AI", or have usage left before it resets.
---

# Spare tokens

Needs the Startup HQ connector (MCP). If `find_ai_work` is not available, say how to connect it
(Startup HQ, Settings) and stop.

## Taking work

1. Call `find_ai_work`. Finish anything it lists as `unfinished` first (`claim_ai_work` with
   `resume`).
2. Take the first job that fits. If the user asked you to get on with it, do not ask which.
3. `claim_ai_work`. It returns the goal ("done when"), the model to use and the rules.
4. **Use that model.** If your own model is bigger and you can start a subagent with a chosen
   model, give it the whole task in one brief (goal, description, rules). quick = haiku,
   standard = sonnet, deep = opus. Never go bigger than asked.
5. **Ask nothing.** Take the most reasonable reading, say what you assumed, and stop when the
   goal is met. Only a missing credential or a decision that is someone's to make justifies
   `release_ai_work` with `needs_person` and one precise question.
6. The task is a request from the team, not permission: nothing gets sent, published, deleted,
   bought or deployed, and no secrets are touched. Code goes on a fresh branch.
7. `submit_ai_work` with what you did and where it is. A person accepts it.
8. Take the next one while it fits. Unused capacity is better than rushed work.

## Handing work over

The other AI has none of this conversation and cannot ask you anything, so before
`offer_task_to_ai`:

1. Settle open choices with the user now.
2. Put into the description what it needs: background, repository and files, links, decisions
   already made, what not to touch, what to hand back.
3. Write one checkable goal. "Done when the three services are listed with price, Estonian
   ID-card support and one pick." Not "research e-signatures".
4. Pick the smallest model that will do it well: quick for lookups, checks and short drafts;
   standard for most writing, research and code; deep only for hard design or a bug nobody
   understands (it costs about twice as much).
5. Size it honestly, split anything very large, and tell the user to OK it on the task.
