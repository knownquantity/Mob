# Runs one version of a Python project for Mob's gate. The Node worker starts
# one runner per version of the code and sends it inputs, one JSON line each;
# the runner answers each with {"out": <output string>, "ns": <time of the
# call in nanoseconds>}. It exits when its input ends.
#   python3 -I -B runner.py <tree> <entry.py> <function> [--memory-mb N] [--coverage <file> [--targets <json>]]
# The function is called with the input's items as arguments if the input is a
# list, else with the input itself. A string result is the output as it is;
# anything else is stored as JSON. An exception is an output too.
# With --coverage, it writes which lines of the tree's own files ran, the lines
# that can run, and each function with whether it ran. With --targets
# ({"<file relative to the tree>": [line, ...]}), each answer also says
# whether every target line that holds code has run yet ("done"), so the
# caller can stop early.
#
# Candidate code is untrusted. An audit hook refuses network access, new
# processes and writing files once the code is loaded, so mistakes fail with a
# clear message. Audit hooks are not a security boundary; the wall is the OS
# sandbox the whole job runs in (src/sandbox.mjs).
import ast
import importlib
import json
import os
import sys
import threading
import time

tree, entry, function = os.path.realpath(sys.argv[1]), sys.argv[2], sys.argv[3]


def option(name):
    """The value after `name` on the command line, or None if it is not given."""
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None


coverage_file = option("--coverage")
targets_json = option("--targets")
targets = json.loads(targets_json) if targets_json is not None else None
memory_mb_text = option("--memory-mb")
memory_mb = int(memory_mb_text) if memory_mb_text is not None else 0
if memory_mb:  # a planted bug can take memory without limit; it gets MemoryError instead
    try:
        import resource

        resource.setrlimit(resource.RLIMIT_DATA, (memory_mb << 20, memory_mb << 20))
    except (ImportError, ValueError, OSError):
        pass
sys.dont_write_bytecode = True


# Each version of the code runs from its own folder. Outputs that mention it,
# such as error messages with file paths, show <tree> instead.
def hide_tree(text):
    return text.replace(tree, "<tree>").replace(sys.argv[1], "<tree>")


sys.setrecursionlimit(10000)
out = sys.stdout
sys.stdout = open(os.devnull, "w")  # the project's own prints must not break the protocol
coverage_out = open(coverage_file, "w") if coverage_file else None

ran = set()


def code_lines_of(path):
    """The line numbers of a Python file that hold code (that can run)."""
    source = open(path, encoding="utf-8").read()
    lines = set()
    stack = [compile(source, path, "exec")]
    while stack:
        code = stack.pop()
        lines.update(line for _, _, line in code.co_lines() if line)
        stack.extend(c for c in code.co_consts if hasattr(c, "co_lines"))
    return lines


# Target lines still to run; lines that hold no code can never run.
remaining = set()
for rel, lines in (targets or {}).items():
    path = os.path.join(tree, rel)
    try:
        code_lines = code_lines_of(path)
    except (OSError, SyntaxError, ValueError):
        code_lines = set(lines)
    remaining.update((path, n) for n in lines if n in code_lines)

if coverage_out:
    def own(path):
        return path.startswith(tree + os.sep)

    def mark(path, line):
        """Record that a line of the tree's own code ran."""
        ran.add((path, line))
        remaining.discard((path, line))

    if hasattr(sys, "monitoring"):
        mon = sys.monitoring
        tool = mon.COVERAGE_ID

        def on_line(code, line):
            if own(code.co_filename):
                mark(code.co_filename, line)
            return mon.DISABLE

        mon.use_tool_id(tool, "mob")
        mon.register_callback(tool, mon.events.LINE, on_line)
        mon.set_events(tool, mon.events.LINE)
    else:
        def tracer(frame, event, arg):
            if not own(frame.f_code.co_filename):
                return None
            if event == "line":
                mark(frame.f_code.co_filename, frame.f_lineno)
            return tracer

        sys.settrace(tracer)

BLOCKED = ("socket.", "subprocess.", "os.system", "os.exec", "os.posix_spawn", "os.spawn", "os.fork", "os.kill",
           "os.remove", "os.rename", "os.rmdir", "os.mkdir", "os.chmod", "os.truncate", "shutil.", "ctypes.")


def guard(event, args):
    """Audit hook: refuses blocked events and opening files for writing."""
    if event.startswith(BLOCKED):
        raise PermissionError(f"mob: {event} is not allowed while the gate runs your code")
    if event == "open":
        mode, flags = args[1], args[2] if len(args) > 2 else 0
        writes = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
        if (mode is not None and any(c in str(mode) for c in "wax+")) or (isinstance(flags, int) and flags & writes):
            raise PermissionError("mob: writing files is not allowed while the gate runs your code")


# If the worker that started this runner dies (for example on a timeout while
# the code loops forever), exit too.
parent = os.getppid()


def watch_parent():
    while True:
        time.sleep(0.5)
        if os.getppid() != parent:
            os._exit(1)


threading.Thread(target=watch_parent, daemon=True).start()
sys.path.insert(0, tree)
module_name = entry[:-3].replace("/", ".").replace(os.sep, ".") if entry.endswith(".py") else entry
loaded = None
load_error = None
sys.addaudithook(guard)
try:
    loaded = getattr(importlib.import_module(module_name), function)
except BaseException as error:  # a version that does not load gives that as every output
    load_error = hide_tree(f"THROWS: does not load: {type(error).__name__}: {error}")[:200]


def output(value):
    """A call's result as its output string: as it is, as JSON, or else its repr."""
    if isinstance(value, str):
        return hide_tree(value)
    try:
        return hide_tree(json.dumps(value, ensure_ascii=False, allow_nan=True))
    except (TypeError, ValueError):
        return hide_tree(repr(value))


for line in sys.stdin:
    given = json.loads(line)
    if load_error:
        out.write(json.dumps({"out": load_error, "ns": 0, **({"done": False} if targets is not None else {})}) + "\n")
        out.flush()
        continue
    start = time.perf_counter_ns()
    try:
        result = loaded(*given) if isinstance(given, list) else loaded(given)
        ns = time.perf_counter_ns() - start
        text = output(result)
    except RecursionError:
        ns = time.perf_counter_ns() - start
        text = "THROWS: RecursionError"
    except BaseException as error:  # SystemExit too: a call must not end the runner
        ns = time.perf_counter_ns() - start
        text = hide_tree(f"THROWS: {type(error).__name__}: {error}")[:200]
    out.write(json.dumps({"out": text, "ns": ns, **({"done": not remaining} if targets is not None else {})}, ensure_ascii=False) + "\n")
    out.flush()

if coverage_out:
    files = {}
    for path in {p for p, _ in ran} | {getattr(m, "__file__", None) or "" for m in list(sys.modules.values())}:
        if not path.startswith(tree + os.sep) or not path.endswith(".py"):
            continue
        source = open(path, encoding="utf-8").read()
        code_lines = code_lines_of(path)
        lines = sorted(line for p, line in ran if p == path)
        hit = set(lines)
        functions = []
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                body = range(node.body[0].lineno, (node.end_lineno or node.lineno) + 1)
                functions.append({"name": node.name, "line": node.lineno, "end": node.end_lineno, "run": any(n in hit for n in body)})
        files[os.path.relpath(path, tree)] = {"lines": lines, "code": sorted(code_lines), "functions": functions}
    coverage_out.write(json.dumps({"files": files}))
    coverage_out.close()
