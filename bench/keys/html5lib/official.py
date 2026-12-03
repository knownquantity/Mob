# The official html5lib-tests tree-construction tests (tests/testdata in the
# html5lib 1.1 sdist), run the way html5lib's own tree_construction.py does,
# with the etree builder. html5lib's pytest suite needs pytest 5 and plugins
# that no longer run on Python 3.13, so this runs the same data directly.
# Usage: python3 -I official.py <tree> <testdata dir>
# Prints one JSON object: { "passed": [ids...], "failed": [ids...] }.
import json
import os
import sys
import warnings

sys.path.insert(0, sys.argv[1])
warnings.simplefilter("ignore")
import html5lib  # noqa: E402
from html5lib import treebuilders  # noqa: E402


def tests_in(path):
    test, key = {}, None
    for line in open(path, encoding="utf-8").read().split("\n"):
        if line.startswith("#"):
            name = line[1:].strip()
            if name == "data" and test:
                yield test
                test = {}
            key = name
            test[key] = ""
            continue
        if key is not None:
            test[key] += line + "\n"
    if test:
        yield test


def convert(data, strip):
    # html5lib's support.convert: drop the first `strip` characters of lines
    # that start with "|".
    return "\n".join(line[strip:] if line.startswith("|") else line for line in data.split("\n"))


passed, failed = [], []
root = os.path.join(sys.argv[2], "tree-construction")
for name in sorted(os.listdir(root)):
    if not name.endswith(".dat"):
        continue
    for i, test in enumerate(tests_in(os.path.join(root, name))):
        ident = f"{name}::{i}"
        data = test.get("data", "")[:-1]
        expected = convert(test.get("document", "").rstrip("\n"), 2)
        container = test.get("document-fragment", "").strip() or None
        scripting = "script-on" in test
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"), namespaceHTMLElements=False)
        try:
            if container:
                tree = parser.parseFragment(data, container=container, scripting=scripting)
            else:
                parser.parse(data, scripting=scripting)
                tree = parser.tree.document._element  # the whole document, with its doctype
            dump = parser.tree.testSerializer(tree)
            got = convert(dump[dump.index("\n") + 1:] if dump.startswith(("#", "|<DOCUMENT_FRAGMENT>")) else dump, 3)
        except Exception as error:  # noqa: BLE001
            got = f"THROWS {type(error).__name__}"
        (passed if got == expected else failed).append(ident)
print(json.dumps({"passed": passed, "failed": failed}))
