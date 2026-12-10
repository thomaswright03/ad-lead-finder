"""Ask AI (leadfinder/ask.py): the pack goes in on stdin, tools stay off, the answer is saved and the pack cleared."""

from __future__ import annotations

import json
import subprocess

from leadfinder import ask


class FakeDB:
    def __init__(self, row):
        self.row = row
        self.calls: list[tuple[str, tuple]] = []

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        row = self.row if "returning" in sql else None
        return type("C", (), {"fetchone": lambda _self: row})()


def test_claude_gets_the_pack_on_stdin_with_no_tools_and_sonnet():
    seen = {}

    def run(cmd, **kw):
        seen["cmd"], seen["input"] = cmd, kw["input"]
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps({"result": "  Most leads stop at Call.  "}), stderr="")

    text, _ = ask.ask_claude(ask.build_input({"periods": {"x": 1}}, [{"role": "user", "content": "Where do leads stop?"}]), run=run)
    assert text == "Most leads stop at Call."
    cmd = seen["cmd"]
    assert cmd[cmd.index("--tools") + 1] == "" and cmd[cmd.index("--model") + 1] == "claude-sonnet-5-5"
    assert '"periods"' in seen["input"] and "OWNER: Where do leads stop?" in seen["input"]
    assert '"periods"' not in " ".join(cmd)  # never on the command line


def test_an_answer_is_saved_and_the_pack_cleared():
    db = FakeDB(([{"role": "user", "content": "hi"}], {"a": 1}))
    assert ask.answer(db, "abc", ask=lambda _t: ("Hello", ""))
    final = db.calls[-1]
    assert "status = 'done'" in final[0] and "pack = null" in final[0] and final[1] == ("Hello", "abc")


def test_a_failed_answer_says_so_and_clears_the_pack():
    db = FakeDB(([{"role": "user", "content": "hi"}], {"a": 1}))
    assert not ask.answer(db, "abc", ask=lambda _t: (None, "token expired"))
    final = db.calls[-1]
    assert "status = 'failed'" in final[0] and "pack = null" in final[0] and "token expired" in final[1][0]


def test_a_question_already_taken_is_left_alone():
    db = FakeDB(None)
    assert not ask.answer(db, "abc", ask=lambda _t: ("never", ""))
    assert len(db.calls) == 1
