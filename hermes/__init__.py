"""Mob for Hermes: a status tool, /mob status, a guard for the gate's files, and the Mob skill."""

import json
import re
import shlex
import shutil
import subprocess
from pathlib import Path

_SKILLS = Path(__file__).parent / "skills"


def _run_mob(args, repo):
    mob = shutil.which("mob")
    if not mob:
        return 127, "", "mob is not installed: run `npm install -g @mobcomputing/mob` (needs Node 22.13+)"
    try:
        done = subprocess.run([mob] + args, cwd=repo or None, capture_output=True, text=True, timeout=1800)
    except (FileNotFoundError, NotADirectoryError):
        return 2, "", f"not a directory: {repo}"
    return done.returncode, done.stdout, done.stderr


def mob_status(args, **kwargs):
    code, out, err = _run_mob(["status", "--json"], args.get("repo"))
    if code != 0:
        return json.dumps({"error": (err or out).strip()})
    return out



STATUS_SCHEMA = {
    "name": "mob_status",
    "description": (
        "Progress of a Mob-guarded repo (https://mob.computer): speed against the original, how many pushes "
        "landed and were refused, refusal reasons, the self-test summary, and the latest pushes. Use it to "
        "track a swarm and to apply its stop rules. Returns `mob status --json`."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "repo": {"type": "string", "description": "Absolute path of the repo where `mob init` ran (not an agent's clone). Default: the current directory."},
        },
    },
}


# The guard. The gate already refuses commits that touch these files; this
# also stops agents from editing the gate's own folder and from going around it.

# The files Mob's gate protects (src/gate.mjs PROTECTED): the contract, the
# inputs the self-test added, and the gate itself.
_PROTECTED = re.compile(r"(^|[^\w.-])(\.mob(?=$|[/\s'\";|&)>])|mob\.config\.mjs|mob\.inputs\.json)")
# Commands that only read; with no redirection they may name a protected file.
_READ_ONLY = {"cat", "head", "tail", "less", "more", "grep", "rg", "ls", "wc", "diff", "stat", "file"}
_READ_ONLY_GIT = {"log", "show", "diff", "status", "blame"}
_GATE_URL = re.compile(r"\S*\.mob/gate\.git/?(?=\s|$)")
_BLOCK = {"action": "block", "message": "Mob: never change mob.config.mjs, mob.inputs.json or anything under .mob/, and never work around the gate. Changing the contract is the user's decision (`mob init --force`). A refused push prints why; fix the change or try another idea."}


def _blocks_path(path):
    parts = Path(path).parts
    return ".mob" in parts or (bool(parts) and parts[-1] in ("mob.config.mjs", "mob.inputs.json"))


def _read_only(words, part):
    """True when this command segment only reads: a known reader, writing nowhere protected."""
    targets = re.findall(r"\d*&?>>?\|?\s*([^\s;&|]+)", part)
    if any(_PROTECTED.search(" " + t) for t in targets) or "tee" in words or any(w.startswith("--output") for w in words):
        return False
    if words and words[0] in _READ_ONLY:
        return True
    return len(words) > 1 and words[0] == "git" and words[1] in _READ_ONLY_GIT


def check_tool_call(tool_name, args):
    """Returns a pre_tool_call directive, or None to let the call run.

    A tripwire for agents, not a sandbox: it blocks file edits, patches,
    Python and shell commands that name a protected file, except plain reads,
    but code can still build a path at run time. The gate refuses commits that
    touch those files either way."""
    args = args or {}
    if tool_name == "tool_call":
        for call in args.get("calls") or []:
            found = check_tool_call((call or {}).get("name"), (call or {}).get("arguments"))
            if found:
                return found
        return None
    if tool_name in ("write_file", "patch") and _blocks_path(str(args.get("path", ""))):
        return _BLOCK
    if tool_name == "patch":
        # V4A mode names its files in "*** Update/Add/Delete/Move File:" headers.
        for line in str(args.get("patch") or "").splitlines():
            if line.lstrip().startswith("***") and _PROTECTED.search(line):
                return _BLOCK
        return None
    if tool_name == "execute_code":
        # Reads and writes cannot be told apart in Python, so refuse any code that names a protected file.
        return _BLOCK if _PROTECTED.search(str(args.get("code", ""))) else None
    if tool_name != "terminal":
        return None
    command = str(args.get("command", ""))
    for part in re.split(r"&&|\|\||;|\||\n", command):
        part = part.strip()
        if not part:
            continue
        try:
            words = shlex.split(part)
        except ValueError:
            words = part.split()
        if words[:2] == ["mob", "init"] and "--force" in words:
            return {"action": "approve", "message": "Mob: `mob init --force` clears the gate and its history. Never run it while a swarm is pushing."}
        if words[:2] == ["git", "push"] and "mob" in words and any(w in ("-f", "--force", "--force-with-lease") or w.startswith(("+", "--force")) for w in words):
            return {"action": "block", "message": "Mob: force pushes are refused. If the push was refused as stale, run `git pull --rebase mob main` and push again."}
        # Cloning the gate is how every agent starts; the clone itself must land outside .mob/.
        named = _GATE_URL.sub("", part) if words[:2] == ["git", "clone"] else part
        if _PROTECTED.search(named) and not _read_only(words, part):
            return _BLOCK
    return None


def _on_pre_tool_call(tool_name, args, task_id="", **kwargs):
    return check_tool_call(tool_name, args)


def _slash(raw_args):
    words = raw_args.split()
    if not words or words[0] != "status":
        return "Usage: /mob status [repo path]"
    code, out, err = _run_mob(["status"], words[1] if len(words) > 1 else None)
    return (out if code == 0 else err or out).strip()


def _cli_setup(subparser):
    subs = subparser.add_subparsers(dest="mob_command")
    status = subs.add_parser("status", help="Show what landed, what was refused, and why")
    status.add_argument("--repo", help="The repo where `mob init` ran (default: current directory)")
    status.add_argument("--json", action="store_true", help="Machine-readable output")
    subparser.set_defaults(func=_cli)


def _cli(args):
    if getattr(args, "mob_command", None) != "status":
        print("Usage: hermes mob status [--repo PATH] [--json]")
        return 1
    code, out, err = _run_mob(["status"] + (["--json"] if args.json else []), args.repo)
    print((out if code == 0 else err or out).rstrip())
    return code


def register(ctx):
    ctx.register_tool(name="mob_status", toolset="mob", schema=STATUS_SCHEMA, handler=mob_status, emoji="🚦")
    ctx.register_hook("pre_tool_call", _on_pre_tool_call)
    ctx.register_command("mob", handler=_slash, description="Mob: what landed, what was refused, and why", args_hint="status [repo]")
    ctx.register_cli_command(name="mob", help="Mob merge gate status", setup_fn=_cli_setup, handler_fn=_cli)
    ctx.register_skill("mob", _SKILLS / "mob" / "SKILL.md")
