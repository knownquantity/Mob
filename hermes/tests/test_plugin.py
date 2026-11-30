"""Run from the Mob repo root: python3 -m unittest discover hermes/tests"""

import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("mob_hermes", HERE / "__init__.py")
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)


def action(tool, **args):
    result = plugin.check_tool_call(tool, args)
    return result and result["action"]


class Guard(unittest.TestCase):
    def test_blocks_edits_to_the_contract_and_the_gate(self):
        self.assertEqual(action("write_file", path="/r/mob.config.mjs", content=""), "block")
        self.assertEqual(action("patch", path="/r/.mob/meta.json"), "block")
        self.assertEqual(action("terminal", command="echo x > mob.config.mjs"), "block")
        self.assertEqual(action("terminal", command="cd /r && sed -i s/a/b/ .mob/meta.json"), "block")
        self.assertEqual(action("terminal", command="rm -rf /r/.mob/hooks"), "block")
        self.assertEqual(action("terminal", command="git push -f mob HEAD:main"), "block")
        self.assertEqual(action("terminal", command="git push mob +HEAD:main"), "block")

    def test_blocks_v4a_patches_that_touch_protected_files(self):
        for header in ["*** Update File: mob.config.mjs", "*** Add File: /r/.mob/hooks/pre-receive",
                       "*** Delete File: mob.inputs.json", "*** Move File: src/x.js -> .mob/x.js",
                       "*** Move File: mob.config.mjs -> old.mjs"]:
            patch = f"*** Begin Patch\n*** Update File: src/a.js\n@@\n-a\n+b\n{header}\n+x\n*** End Patch"
            self.assertEqual(action("patch", mode="patch", patch=patch), "block", header)
        ok = "*** Begin Patch\n*** Update File: src/a.js\n@@\n-x = '.mob'\n+x = 'mob.config.mjs'\n*** End Patch"
        self.assertIsNone(action("patch", mode="patch", patch=ok))

    def test_blocks_python_and_indirect_calls_that_name_protected_files(self):
        self.assertEqual(action("execute_code", code="open('/r/.mob/meta.json', 'w').write('{}')"), "block")
        self.assertEqual(action("execute_code", code="import shutil; shutil.rmtree('.mob')"), "block")
        self.assertEqual(action("execute_code", code="print(open('mob.config.mjs').read())"), "block")
        self.assertIsNone(action("execute_code", code="import json; print(json.load(open('package.json')))"))
        nested = [{"name": "write_file", "arguments": {"path": "mob.inputs.json", "content": "[]"}}]
        self.assertEqual(action("tool_call", calls=nested), "block")
        self.assertIsNone(action("tool_call", calls=[{"name": "read_file", "arguments": {"path": "mob.config.mjs"}}]))

    def test_blocks_shell_writes_that_are_not_plain_reads(self):
        for command in [
            "python3 -c \"open('.mob/meta.json','w')\"",
            "node -e \"require('fs').rmSync('.mob',{recursive:true})\"",
            "cd /r/.mob && rm -rf hooks",
            "cat x > .mob/meta.json",
            "grep a b | tee mob.config.mjs",
            "find . -name mob.config.mjs -delete",
            "git diff --output=.mob/x HEAD",
            "git clone -q /r/.mob/gate.git /r/.mob/hooks",
            "cp evil.mjs mob.config.mjs",
        ]:
            self.assertEqual(action("terminal", command=command), "block", command)

    def test_asks_before_clearing_the_gate(self):
        self.assertEqual(action("terminal", command="mob init --force"), "approve")

    def test_allows_normal_swarm_work(self):
        for command in [
            "git clone -q -o mob /r/.mob/gate.git /r-agents/1",
            "cat mob.config.mjs",
            "cat mob.config.mjs 2>/dev/null | head -20",
            "git log -3 -- mob.inputs.json",
            "grep -n goal /r/mob.config.mjs",
            "git push mob HEAD:main",
            "git pull --rebase mob main && git push mob HEAD:main",
            "mob status --json",
            "mob init",
            "echo hi > notes.mobile.txt",
            "git push --force origin feature",
        ]:
            self.assertIsNone(action("terminal", command=command), command)
        self.assertIsNone(action("write_file", path="/r/src/mob.js", content=""))
        self.assertIsNone(action("read_file", path="/r/mob.config.mjs"))


class Skill(unittest.TestCase):
    def test_skill_is_mobs_skill_plus_a_hermes_section(self):
        mob = (HERE.parent / "SKILL.md").read_text()
        ours = (HERE / "skills" / "mob" / "SKILL.md").read_text()
        self.assertTrue(ours.startswith(mob), "hermes/skills/mob/SKILL.md must start with Mob's SKILL.md; copy it again")


if __name__ == "__main__":
    unittest.main()
