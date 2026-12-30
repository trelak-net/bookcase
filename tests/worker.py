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
    def test_pull_and_submit(self):
        with tempfile.TemporaryDirectory() as d:
            binary = Path(d) / "codex"
            binary.write_text("""#!/bin/sh
set -eu
test -z "${BOOKCASE_SCAN_TOKEN:-}"
test -f schema.json
test "$(cat photo.jpg)" = fake
echo '{"items":[{"title":"Test","author":"A","kind":"Album","identifier":"","language":"PL","position":"1","box":[1,2,3,4]}]}' >result.json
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
                        "mode": "shelf",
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
