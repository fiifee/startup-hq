#!/usr/bin/env python3
"""Claude Code status line that tells Startup HQ how much of your plan is left.

It sends only the two usage percentages and their reset times. No prompts, files or logins.
Setup is in README.md next to this file. To keep a status line you already have, pass its
command as the arguments: usage-statusline.py my-statusline --its-flags
"""
import json, os, subprocess, sys, time, urllib.request
from pathlib import Path

EVERY = 120  # seconds between reports
STAMP = Path.home() / ".cache" / "startup-hq-usage"


def report(data):
    """The tool's arguments from Claude Code's status line JSON; empty when it has no limits."""
    limits = data.get("rate_limits") or {}
    out = {}
    for window, name in (("five_hour", "five_hour"), ("seven_day", "week")):
        w = limits.get(window) or {}
        used = w.get("used_percentage")
        if isinstance(used, (int, float)):
            out[name + "_used"] = max(0, min(100, used))
            if isinstance(w.get("resets_at"), (int, float)):
                out[name + "_resets_at"] = w["resets_at"]
    return out


def send(args):
    url = os.environ.get("STARTUP_HQ_URL", "").rstrip("/")
    token = os.environ.get("STARTUP_HQ_TOKEN", "")
    # The token only ever goes over https (or to your own machine, for development).
    if not token or not (url.startswith("https://") or url.startswith("http://localhost:")):
        return
    plan = os.environ.get("STARTUP_HQ_PLAN")
    if plan in ("pro", "max", "ultra"):
        args = {**args, "plan": plan}
    request = urllib.request.Request(
        url + "/api/v1/tools/report_ai_capacity",
        data=json.dumps(args).encode(),
        headers={"authorization": "Bearer " + token, "content-type": "application/json"},
    )
    urllib.request.urlopen(request, timeout=10).close()


def main():
    raw = sys.stdin.read()
    try:
        args = report(json.loads(raw))
    except (ValueError, AttributeError):
        args = {}

    if len(sys.argv) > 1:
        sys.stdout.write(subprocess.run(sys.argv[1:], input=raw, capture_output=True, text=True).stdout)
    else:
        print(" · ".join(f"{label} {args[key]:.0f}%" for key, label in (("five_hour_used", "5h"), ("week_used", "week")) if key in args))
    sys.stdout.flush()

    due = not STAMP.exists() or time.time() - STAMP.stat().st_mtime >= EVERY
    if args and due:
        STAMP.parent.mkdir(parents=True, exist_ok=True)
        STAMP.touch()
        # In the background, so a slow network never holds up the status line.
        if os.fork() == 0:
            devnull = os.open(os.devnull, os.O_RDWR)
            for fd in (0, 1, 2):
                os.dup2(devnull, fd)
            try:
                send(args)
            finally:
                os._exit(0)


if __name__ == "__main__":
    main()
