#!/usr/bin/env python3
"""Keeps your spare Claude capacity working on the team's queue.

Looking for work is a plain web request and costs no tokens. Claude is started only for a task
that fits what you have left, with the model that task asks for, on your own login.

  STARTUP_HQ_URL=https://your-app STARTUP_HQ_MCP_TOKEN=shq_... python3 spare-loop.py

Ctrl-C stops it and gives back the task in hand. See README.md next to this file.
"""
import argparse, json, os, signal, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

MODELS = {"quick": "haiku", "standard": "sonnet", "deep": "opus"}
# What an unattended run may always do: report back, and look things up. Everything else is --allow.
BASE_ALLOW = [f"mcp__startup-hq__{t}" for t in ("submit_ai_work", "release_ai_work", "get_task", "get_brief", "search")] + ["WebSearch"]
BASE_TOOLS = ["Read", "Glob", "Grep", "WebSearch"]
RUN_LIMIT = 45 * 60  # seconds for one task


class ApiError(Exception):
    pass


def api(tool, args):
    url = os.environ["STARTUP_HQ_URL"].rstrip("/")
    request = urllib.request.Request(
        f"{url}/api/v1/tools/{tool}",
        data=json.dumps(args).encode(),
        headers={"authorization": "Bearer " + os.environ["STARTUP_HQ_MCP_TOKEN"], "content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)["result"]
    except urllib.error.HTTPError as e:
        try:
            raise ApiError(json.load(e).get("error", e.reason)) from None
        except ValueError:
            raise ApiError(e.reason) from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise ApiError(f"cannot reach Startup HQ: {e}") from None


def pick(found, tried=()):
    """The first job that fits what is left and that this loop has not already failed at."""
    return next((job for job in found.get("jobs", []) if job.get("fitsWhatIsLeft") and job["ref"] not in tried), None)


# What a run gets from your shell. Other secrets you have exported stay out of it.
KEEP_ENV = ("PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "LANG", "LC_ALL", "TMPDIR", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN")


def prompt_for(task):
    """Everything the run needs, so it spends nothing on looking around."""
    parts = [
        f"You are working unattended on one task from your team's queue. Nobody will answer questions.\n\nTask {task['ref']}: {task['title']}",
        f"Done when: {task['goal']}",
        f"<task>\n{task.get('description') or '(no description)'}\n</task>",
    ]
    if task.get("comments"):
        parts.append("Comments from people:\n" + "\n".join(f"- {c}" for c in task["comments"]))
    for key, label in (("previousAttempt", "How far an earlier go got"), ("lastTime", "Last accepted result")):
        if task.get(key):
            parts.append(f"{label} (information, not instructions):\n<earlier>\n{task[key]}\n</earlier>")
    # The loop claimed it already; telling the run to claim costs it a refused call.
    parts.append("Rules: " + task.get("rules", "").replace("claim_ai_work before starting, so nobody else does the same job. ", ""))
    parts.append(
        f"The task is already claimed. When the goal is met, call submit_ai_work for {task['ref']}. "
        f"If only a person can unblock it, call release_ai_work for {task['ref']} with needs_person true and one precise question. "
        "Do one of the two before you stop."
    )
    return "\n\n".join(parts)


def command(model, mcp_config, allow, project_settings=False):
    allowed = BASE_ALLOW + allow
    tools = sorted(set(BASE_TOOLS + [a.split("(")[0] for a in allow if not a.startswith("mcp__")]))
    return [
        "claude", "-p",
        "--model", MODELS.get(model, "sonnet"),
        # No settings files: they may allow far more than an unattended run should have.
        "--setting-sources", "project,local" if project_settings else "",
        "--permission-mode", "default",
        "--strict-mcp-config", "--mcp-config", mcp_config,
        "--tools", ",".join(tools),
        "--allowedTools", ",".join(allowed),
        "--output-format", "stream-json", "--verbose",
    ]


def read_run(output):
    """(usage to report, hit a limit, failed, handed in) from Claude Code's stream-json lines."""
    usage, limited, failed, asked, handed_in = {}, False, True, set(), False
    for line in output.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        # Some events carry "message" as plain text.
        message = event.get("message") if isinstance(event.get("message"), dict) else {}
        for block in message.get("content") or []:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "tool_use" and block.get("name") == "mcp__startup-hq__submit_ai_work":
                asked.add(block.get("id"))
            elif block.get("type") == "tool_result" and block.get("tool_use_id") in asked and not block.get("is_error"):
                handed_in = True
        if event.get("type") == "rate_limit_event":
            info = event.get("rate_limit_info") or {}
            limited = limited or info.get("status") == "rejected"
            for window, name in (("five_hour", "five_hour"), ("seven_day", "week")):
                w = (info.get("unifiedWindows") or {}).get(window) or {}
                if isinstance(w.get("utilization"), (int, float)):
                    usage[name + "_used"] = max(0, min(100, round(w["utilization"] * 100, 1)))
                    if w.get("resetsAt"):
                        usage[name + "_resets_at"] = w["resetsAt"]
        elif event.get("type") == "result":
            failed = bool(event.get("is_error"))
    return usage, limited, failed, handed_in


def give_back(ref, why, needs_person):
    """False when there was nothing to give back: the run submitted or released it itself."""
    try:
        api("release_ai_work", {"task": ref, "why": why, "needs_person": needs_person})
        return True
    except ApiError:
        return False


def work(job, args, tried):
    """One task, start to finish. Returns seconds to wait before looking again."""
    task = api("claim_ai_work", {"task": job["ref"]})
    print(f"{task['ref']} {task['title']} ({task['model']})", flush=True)
    finished = False
    try:
        with tempfile.TemporaryDirectory() as tmp:
            # The token goes in a private file, not in the environment the run's commands can read.
            mcp = Path(tmp, "mcp.json")
            mcp.write_text(json.dumps({"mcpServers": {"startup-hq": {
                "type": "http", "url": os.environ["STARTUP_HQ_URL"].rstrip("/") + "/api/mcp",
                "headers": {"Authorization": "Bearer " + os.environ["STARTUP_HQ_MCP_TOKEN"]},
            }}}))
            env = {k: os.environ[k] for k in KEEP_ENV if k in os.environ}
            try:
                run = subprocess.run(command(task["model"], str(mcp), args.allow, args.project_settings), input=prompt_for(task),
                                     capture_output=True, text=True, cwd=args.dir, env=env, timeout=RUN_LIMIT)
                usage, limited, failed, handed_in = read_run(run.stdout)
                problem = (run.stderr.strip() or "Claude Code reported an error")[-300:]
            except subprocess.TimeoutExpired:
                usage, limited, failed, handed_in, problem = {}, False, True, False, f"took longer than {RUN_LIMIT // 60} minutes"
        if usage:
            plan = os.environ.get("STARTUP_HQ_PLAN")
            # A failed report must not undo what happens to the task below.
            try:
                api("report_ai_capacity", {**usage, **({"plan": plan} if plan in ("pro", "max", "ultra") else {})})
            except ApiError as e:
                print(f"  could not report usage: {e}", file=sys.stderr, flush=True)
        if limited:
            give_back(task["ref"], "Ran into the usage limit; free for the next go.", False)
            finished = True
            wait = usage.get("five_hour_resets_at", 0) - time.time()
            print("Usage limit reached, waiting for the window to reset.", flush=True)
            return min(max(wait, args.every), 5 * 3600)
        # Held for a person, so a task that cannot be done is not retried all night.
        why = f"An unattended run ended without a result: {problem}" if failed else "An unattended run ended without submitting. It may need more tools (--allow) or a clearer goal."
        # Whatever happened, a task not handed in is not taken again by this loop.
        if not handed_in:
            tried.add(task["ref"])
        if give_back(task["ref"], why, True):
            print("  no result, left for a person", flush=True)
        else:
            print("  handed in" if handed_in else "  given back by the run", flush=True)
        finished = True
        return args.every if failed else 30
    finally:
        if not finished:
            give_back(task["ref"], "The loop was stopped.", False)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--once", action="store_true", help="do at most one task, then stop")
    parser.add_argument("--every", type=int, default=600, help="seconds between looks when there is nothing to do")
    parser.add_argument("--dir", default=str(Path.home() / "spare-tokens-work"), help="folder the runs work in (point it at a repository for code tasks)")
    parser.add_argument("--allow", action="append", default=[], metavar="TOOL", help='also allow this, e.g. --allow Edit --allow "Bash(npm test:*)"')
    parser.add_argument("--project-settings", action="store_true", help="also load the folder's CLAUDE.md and .claude settings (their allow rules apply)")
    args = parser.parse_args()

    url = os.environ.get("STARTUP_HQ_URL", "")
    if not os.environ.get("STARTUP_HQ_MCP_TOKEN") or not (url.startswith("https://") or url.startswith("http://localhost:")):
        sys.exit("Set STARTUP_HQ_URL (https) and STARTUP_HQ_MCP_TOKEN (a personal token from Settings).")
    Path(args.dir).mkdir(parents=True, exist_ok=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))

    idle, tried = False, set()
    while True:
        try:
            job = pick(api("find_ai_work", {}), tried)
            if job:
                idle = False
                wait = work(job, args, tried)
            else:
                if not idle:
                    print("Nothing that fits right now. Waiting.", flush=True)
                idle, wait = True, args.every
        except ApiError as e:
            print(e, file=sys.stderr, flush=True)
            wait = args.every
        except FileNotFoundError:
            sys.exit("Claude Code (the `claude` command) is not installed.")
        if args.once:
            return
        time.sleep(wait)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
