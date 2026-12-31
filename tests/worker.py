import base64
import json
import os
import sys
import tempfile
import time
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "worker"))
import agent
import enrich


class WorkerTest(unittest.TestCase):
    def test_release(self):
        root = Path(__file__).resolve().parents[1]
        version = ET.parse(root / "Bookcase.csproj").findtext("./PropertyGroup/Version")
        self.assertEqual(agent.VERSION, version)
        self.assertEqual(
            json.loads((root / "package.json").read_text())["version"], version
        )
        lock = json.loads((root / "package-lock.json").read_text())
        self.assertEqual(lock["version"], version)
        self.assertEqual(lock["packages"][""]["version"], version)
        self.assertIn(f"## [{version}]", (root / "CHANGELOG.md").read_text())

    def test_unsourced_categories(self):
        item = {"title": "Test", "subtitle": "Poradnik"}
        response = {
            "index": 0,
            "inferredCategories": ["Poradnik"],
            "identifiers": ["9780306406157"],
            "summary": "Missing source",
            "sources": [],
        }
        with patch.object(enrich, "research", return_value=[response]):
            result = enrich.enrich([dict(item)], time.monotonic() + 80)
            self.assertEqual(result, [{**item, "inferredCategories": ["Poradnik"]}])
        with patch.object(enrich, "research", side_effect=TimeoutError()):
            self.assertEqual(
                enrich.enrich(result, time.monotonic() + 80)[0]["inferredCategories"],
                ["Poradnik"],
            )

    def test_existing_book(self):
        item = {
            "title": "Test",
            "notes": "private",
            "photoLocation": "private",
            "author": "Known",
        }
        result = {
            "index": 0,
            "author": "Other",
            "categories": ["Historia"],
            "series": [],
            "identifiers": ["9780306406157"],
            "publisher": "Press",
            "subtitle": "",
            "language": "PL",
            "summary": "Summary",
            "summaryUrl": "https://example.org/test",
            "sources": ["https://example.org/test"],
        }
        with (
            patch.object(agent, "request") as req,
            patch.object(agent, "recognize") as see,
            patch.object(enrich, "research", return_value=[result]) as research,
            patch.object(
                enrich, "cover", return_value={"coverSource": "https://example.org/art"}
            ),
        ):
            req.side_effect = [{"lease": "example", "id": 9, "lookup": item}, None]
            agent.process("https://example.test", "fake")
            see.assert_not_called()
            self.assertEqual(
                research.call_args.args[0],
                [{"index": 0, "title": "Test", "author": "Known"}],
            )
            answer = req.call_args.args[3]["items"][0]
            self.assertEqual(answer["author"], "Known")
            self.assertEqual(answer["summary"], "Summary")
            self.assertEqual(answer["identifiers"], result["identifiers"])
            self.assertNotIn("identifier", answer)
            self.assertIn("coverSource", answer)

    def test_failed_search(self):
        rows = [{"title": "Test"}]
        with patch.object(enrich, "research", side_effect=TimeoutError()):
            self.assertEqual(
                enrich.enrich(rows, time.monotonic() + 80), [{"title": "Test"}]
            )
        with patch.object(
            enrich,
            "research",
            return_value=[{"index": 0, "sources": ["http://example.org"]}],
        ):
            self.assertEqual(
                enrich.enrich(rows, time.monotonic() + 80), [{"title": "Test"}]
            )
        with patch.object(enrich, "research") as research:
            enrich.enrich(rows, time.monotonic())
            research.assert_not_called()

    def test_catalog_search(self):
        def run(command, **options):
            self.assertIn('web_search="live"', command)
            self.assertNotIn("--image", command)
            self.assertIn("--ignore-user-config", command)
            self.assertNotIn("BOOKCASE_SCAN_TOKEN", options["env"])
            self.assertNotIn(b"private", options["input"])
            self.assertFalse((Path(options["cwd"]) / "photo.jpg").exists())
            (Path(options["cwd"]) / "result.json").write_text('{"items":[]}')

        with patch.object(enrich.subprocess, "run", side_effect=run):
            self.assertEqual(enrich.research([{"index": 0, "title": "Test"}], 10), [])

    def test_cover(self):
        for url in [
            "file:///tmp/test",
            "http://example.org",
            "https://user@example.org",
            "https://example.org:8080",
        ]:
            self.assertFalse(enrich.public_url(url))
        with (
            patch.object(
                enrich.socket,
                "getaddrinfo",
                return_value=[(2, 1, 6, "", ("127.0.0.1", 443))],
            ),
            patch.object(enrich.socket, "socket") as connect,
        ):
            with self.assertRaises(OSError):
                enrich.download("https://example.org/")
            connect.assert_not_called()
        with patch.object(enrich, "download", side_effect=[None, b"image"]) as get:
            answer = enrich.cover(
                {"identifier": "9780306406157"},
                {"coverPage": "https://example.org/book"},
            )
            self.assertIn("openlibrary.org", get.call_args.args[0])
            self.assertEqual(base64.b64decode(answer["coverData"]), b"image")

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
echo '{"items":[{"title":"Test","author":"A","kind":"Album","identifier":"","language":"PL","inferredCategories":["Sztuka"]}]}' >result.json
""")
            binary.chmod(0o700)
            with (
                patch.dict(
                    os.environ,
                    PATH=d + ":" + os.environ["PATH"],
                    BOOKCASE_SCAN_TOKEN="fake",
                ),
                patch.object(agent, "request") as req,
                patch.object(
                    agent, "enrich", side_effect=lambda items, deadline: items
                ),
            ):
                req.side_effect = [
                    {
                        "lease": "example",
                        "jpeg": base64.b64encode(b"fake").decode(),
                        "mode": "group",
                        "id": 9,
                        "acknowledgeRecognition": True,
                    },
                    None,
                    None,
                ]
                self.assertTrue(agent.process("https://example.test", "fake"))
                self.assertEqual(req.call_args_list[1].args[2], "9/recognized")
                self.assertEqual(req.call_args.args[2], "9")
                self.assertEqual(req.call_args.args[3]["items"][0]["title"], "Test")
                self.assertEqual(
                    req.call_args.args[3]["items"][0]["inferredCategories"], ["Sztuka"]
                )

    def test_failure(self):
        with patch.object(
            agent, "request", side_effect=[{"lease": "test", "id": 1}, None]
        ) as req:
            self.assertTrue(agent.process("https://example.test", "fake"))
            self.assertTrue(req.call_args.args[3]["failed"])


if __name__ == "__main__":
    unittest.main()
