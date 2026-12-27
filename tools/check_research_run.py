#!/usr/bin/env python3
"""Completion check for the weekly wine research run.

Run it as the LAST step, before the final report. It exits 0 only if every wine
the run took was written back and the report covers it. It exits 1 and lists
each problem otherwise. It never prints the script address or any token.

Files it expects, all in one run folder (default /tmp/wine-run, or argv[1]):
  ids.txt            one wine id per line: every wine the run took from the pending list
  reply-<id>.json    the script's reply to each write (curl output, saved to a file)
  report.txt         the plain-text report the run is about to send
Hook mode: add --hook to run as a Claude Code Stop hook (see tools/README or the settings file).
Environment:
  API_URL            the script address (read from index.html, never printed)
  CHECK_PENDING_FILE optional, for tests: a local JSON file used in place of the live pending list
"""
import json, os, re, subprocess, sys

args = [a for a in sys.argv[1:] if a != "--hook"]
hook = "--hook" in sys.argv[1:]
run = args[0] if args else "/tmp/wine-run"
problems = []

if hook:
    # Claude Code Stop hook mode. Stay silent unless this session is a research run.
    # Exit 2 blocks the stop and sends our message back to Claude. Never loop.
    try:
        if json.load(sys.stdin).get("stop_hook_active"):
            sys.exit(0)
    except (ValueError, AttributeError):
        pass
    if not os.path.isfile(os.path.join(run, "ids.txt")):
        sys.exit(0)


def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return None


ids_text = read(os.path.join(run, "ids.txt"))
if ids_text is None:
    print("FAIL: no ids.txt in " + run + ". Save the id of every wine you took, one per line.")
    sys.exit(1)
ids = [x.strip() for x in ids_text.splitlines() if x.strip()]
if not ids:
    print("OK: no wines were taken this run (nothing to check).")
    sys.exit(0)

# 1. every write got a success reply
for i in ids:
    raw = read(os.path.join(run, "reply-%s.json" % i))
    if raw is None:
        problems.append("wine %s: no saved reply (reply-%s.json). It may not have been written." % (i, i))
        continue
    try:
        data = json.loads(raw)
    except ValueError:
        problems.append("wine %s: reply is not JSON (the script may have returned an error page)." % i)
        continue
    if data.get("success") is not True:
        problems.append("wine %s: reply was not success:true (%s)." % (i, str(data.get("error", "no error text"))[:120]))

# 2. none of the taken wines is still waiting for research
pending_file = os.environ.get("CHECK_PENDING_FILE")
pending_raw = None
if pending_file:
    pending_raw = read(pending_file)
else:
    api = os.environ.get("API_URL")
    if not api:
        problems.append("API_URL is not set, so the live pending list could not be checked.")
    else:
        try:
            # The key goes in the request body (stdin), never in the address or command line.
            body = json.dumps({"action": "pending", "token": os.environ.get("WINE_RESEARCH_TOKEN", "")})
            pending_raw = subprocess.run(["curl", "-sL", "--max-time", "60", "-d", "@-", api],
                                         input=body, capture_output=True, text=True, timeout=90).stdout
        except Exception:
            problems.append("could not reach the script to re-check the pending list.")
if pending_raw is not None:
    try:
        # A refusal has no "wines" list. It must fail here, not pass as "nothing pending".
        still = {str(w.get("id")) for w in json.loads(pending_raw)["wines"]}
        for i in ids:
            if i in still:
                problems.append("wine %s: still marked 'needs research' after the write." % i)
    except (ValueError, AttributeError, KeyError, TypeError):
        problems.append("the pending list reply could not be read.")

# 3. the report covers every wine and every required item
report = read(os.path.join(run, "report.txt"))
if report is None:
    problems.append("no report.txt. Save the plain-text report you are about to send.")
else:
    low = report.lower()
    required = ["blind score", "community score", "drinking window", "sources searched", "needs review"]
    for item in required:
        if item not in low:
            problems.append("report is missing '%s'." % item)
    for i in ids:
        if not re.search(r"(?<![0-9])%s(?![0-9])" % re.escape(i), report) and ("wine %s" % i) not in low:
            problems.append("report has no block that names wine id %s (put 'id %s' in its heading)." % (i, i))
    if "blank" not in low and "no blanks" not in low:
        problems.append("report does not say 'blank' or 'no blanks'. Every blank needs a reason.")
    if re.search(r"https://script\.google\.com/macros", report):
        problems.append("report contains the script address. Remove it.")
    key = os.environ.get("WINE_RESEARCH_TOKEN")
    if key and key in report:
        problems.append("report contains the research key. Remove it.")

if problems:
    out = sys.stderr if hook else sys.stdout
    print("FAIL: %d problem(s). Fix each one, then run this check again (at most twice)." % len(problems), file=out)
    for p in problems:
        print(" - " + p, file=out)
    sys.exit(2 if hook else 1)
print("OK: %d wine(s) written back, none still pending, report complete." % len(ids))
