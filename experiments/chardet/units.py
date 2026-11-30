# Lists the pieces of chardet left to port, for run.mjs. Reads (parses, never
# runs) every .py file under <tree>/chardet and prints JSON: one entry per
# function or method with its file, name, lines, statement count, whether it
# is already ported (it calls _rs and keeps at most 4 statements), and the
# other chardet functions it calls (by id "<file>:<name>").
#   python3 -I -B units.py <tree>
import ast
import json
import os
import sys

ROOT = os.path.join(sys.argv[1], "chardet")
# Not on the detection path: the CLI, the accuracy helpers, the version file
# and a deprecated shim.
SKIP = {"__main__.py", "cli.py", "evaluation.py", "_version.py", "equivalences.py"}


def statements(node):
    """Statements in a function body, without docstrings and nested defs."""
    n = 0
    for child in ast.walk(node):
        if child is node or not isinstance(child, ast.stmt):
            continue
        if isinstance(child, ast.Expr) and isinstance(child.value, ast.Constant):
            continue
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        n += 1
    return n


def module_of(rel):
    return rel[:-3].replace(os.sep, ".").removesuffix(".__init__")


files = {}
for d, _, names in os.walk(ROOT):
    for f in sorted(names):
        rel = os.path.relpath(os.path.join(d, f), ROOT)
        if f.endswith(".py") and rel not in SKIP:
            files[rel] = ast.parse(open(os.path.join(d, f), encoding="utf-8").read())
by_module = {module_of(rel): rel for rel in files}

units = []
for rel, tree in files.items():
    own = {}
    imported = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            own[node.name] = node.name
        elif isinstance(node, ast.ClassDef):
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    own[f"{node.name}.{item.name}"] = f"{node.name}.{item.name}"
        elif isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("chardet"):
            target = by_module.get(node.module.removeprefix("chardet").lstrip(".") or "__init__")
            for alias in node.names:
                if target:
                    imported[alias.asname or alias.name] = f"chardet/{target}:{alias.name}"

    def add(fn, cls=None):
        name = f"{cls}.{fn.name}" if cls else fn.name
        calls = set()
        uses_rs = False
        for n in ast.walk(fn):
            if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id == "_rs":
                uses_rs = True
            if not isinstance(n, ast.Call):
                continue
            f = n.func
            if isinstance(f, ast.Name):
                if f.id in own:
                    calls.add(f"chardet/{rel}:{f.id}")
                elif f.id in imported:
                    calls.add(imported[f.id])
            elif cls and isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id in ("self", "cls"):
                if f"{cls}.{f.attr}" in own:
                    calls.add(f"chardet/{rel}:{cls}.{f.attr}")
        count = statements(fn)
        unit_id = f"chardet/{rel}:{name}"
        calls.discard(unit_id)
        units.append({"id": unit_id, "file": f"chardet/{rel}", "name": name, "line": fn.lineno, "end": fn.end_lineno,
                      "statements": count, "ported": uses_rs and count <= 4, "calls": sorted(calls)})

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            add(node)
        elif isinstance(node, ast.ClassDef):
            for item in node.body:
                if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    add(item, node.name)

known = {u["id"] for u in units}
for u in units:
    u["calls"] = [c for c in u["calls"] if c in known]
print(json.dumps(units))
