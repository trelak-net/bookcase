import base64
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "worker"))
import agent


class WorkerTest(unittest.TestCase):
    def test_restricted_command(self):
        def capture(command, **options):
            args = command[: command.index("--")]
            self.assertNotIn("--no-subagents", args)
            self.assertNotIn("--web-search", args)
            self.assertEqual(args[args.index("--sandbox") + 1], "read-only")
            self.assertIn('web_search="disabled"', args)
            disabled = {
                args[i + 1] for i, flag in enumerate(args) if flag == "--disable"
            }
            self.assertTrue({"multi_agent", "multi_agent_v2", "shell_tool"} <= disabled)
            (Path(options["cwd"]) / "result.json").write_text('{"items":[]}')

        with patch.object(agent.subprocess, "run", side_effect=capture):
            self.assertEqual(agent.recognize({"mode": "book", "jpeg": "ZmFrZQ=="}), [])

    def test_image_cleanup(self):
        for error in [False, True]:
            folders = []

            def recognize(command, folders=folders, error=error, **options):
                folder = Path(options["cwd"])
                folders.append(folder)
                self.assertEqual((folder / "photo.jpg").read_bytes(), b"fake")
                if error:
                    raise OSError()
                (folder / "result.json").write_text('{"items":[]}')

            with patch.object(agent.subprocess, "run", side_effect=recognize):
                job = {"mode": "group", "jpeg": "ZmFrZQ=="}
                if error:
                    with self.assertRaises(OSError):
                        agent.recognize(job)
                else:
                    agent.recognize(job)
            self.assertFalse(folders[0].exists())

    def test_pull_and_submit(self):
        with tempfile.TemporaryDirectory() as d:
            binary = Path(d) / "codex"
            binary.write_text("""#!/bin/sh
set -eu
test -z "${BOOKCASE_SCAN_TOKEN:-}"
test -f schema.json
test "$(cat photo.jpg)" = fake
echo '{"items":[{"title":"Test","author":"A","kind":"Album","identifier":"","language":"PL"}]}' >result.json
""")
            binary.chmod(0o700)
            with (
                patch.dict(
                    os.environ,
                    PATH=d + ":" + os.environ["PATH"],
                    BOOKCASE_SCAN_TOKEN="fake",
                ),
                patch.object(agent, "request") as req,
            ):
                req.side_effect = [
                    {
                        "lease": "example",
                        "jpeg": base64.b64encode(b"fake").decode(),
                        "mode": "group",
                        "id": 9,
                    },
                    None,
                ]
                self.assertTrue(agent.process("https://example.test", "fake"))
                self.assertEqual(req.call_args.args[2], "9")
                self.assertEqual(req.call_args.args[3]["items"][0]["title"], "Test")

    def test_failure(self):
        with patch.object(
            agent, "request", side_effect=[{"lease": "test", "id": 1}, None]
        ) as req:
            self.assertTrue(agent.process("https://example.test", "fake"))
            self.assertTrue(req.call_args.args[3]["failed"])


if __name__ == "__main__":
    unittest.main()
