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

    def test_asks_before_clearing_the_gate(self):
        self.assertEqual(action("terminal", command="mob init --force"), "approve")

    def test_allows_normal_swarm_work(self):
        for command in [
            "git clone -q -o mob /r/.mob/gate.git /r-agents/1",
            "cat mob.config.mjs",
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
