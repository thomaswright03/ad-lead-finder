"""The flyer chat at /ai (Thomas, 2026-12-16): leadfinder/aichat.py. Claude and the flyer maker are stand-ins."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from leadfinder import aichat

ROOT = Path(__file__).resolve().parents[1]
BLOCK = '{"business": "D1 Window Tint", "service": "window tint", "area": "Mesa, AZ", "phone": "(480) 555-0123", "notes": "punch word rolls", "count": "3"}'


def test_the_flyer_block_is_taken_out_of_the_answer_and_cleaned():
    shown, job = aichat.split_reply(f"On it.\n\n```flyer\n{BLOCK}\n```")
    assert shown == "On it." and job["business"] == "D1 Window Tint" and job["count"] == 3 and job["website"] == ""
    assert aichat.order_for(job)["package"] == "animated-3" and aichat.order_for(job)["flyerPhone"] == "(480) 555-0123"


def test_no_usable_block_means_no_flyer():
    assert aichat.split_reply("Just talking.") == ("Just talking.", None)
    assert aichat.split_reply('```flyer\n{"business": "X"}\n```')[1] is None  # service is required
    assert aichat.split_reply("```flyer\n{not json}\n```")[1] is None
    job = aichat.clean_job({"business": "B" * 500, "service": "s", "count": 7, "notes": "n" * 5000})
    assert len(job["business"]) == 120 and len(job["notes"]) == 1500 and job["count"] == 1
    assert aichat.order_for(job)["package"] == "animated"


class Db:
    """Just enough of a database connection: remembers every statement, answers the reads the code makes."""

    def __init__(self, rows):
        self.rows, self.sql = list(rows), []

    def execute(self, q, params=()):
        self.sql.append((" ".join(q.split()), params))
        return SimpleNamespace(fetchone=lambda: self.rows.pop(0) if self.rows else None, fetchall=lambda: self.rows.pop(0) if self.rows else [])


def test_a_plain_answer_is_saved_as_done_and_a_flyer_ask_waits_for_the_maker():
    seen = {}

    def ask(text):
        seen["text"] = text
        return "Sure.", ""

    db = Db([(7, 3), [("user", "hi", None)]])
    assert aichat.reply(db, "ref", ask=ask) is False and "OWNER: hi" in seen["text"]
    assert any("status = 'done'" in q for q, _ in db.sql)

    db = Db([(7, 3), [("user", "make one", None)]])
    assert aichat.reply(db, "ref", ask=lambda t: (f"Making it.\n```flyer\n{BLOCK}\n```", "")) is True
    saved = [p for q, p in db.sql if "set content" in q and "job" in q][0]
    assert "Making it now" in saved[0] and json.loads(saved[1])["business"] == "D1 Window Tint"


def test_a_failed_answer_says_so_and_a_reply_is_taken_once():
    db = Db([(7, 3), []])
    assert aichat.reply(db, "ref", ask=lambda t: (None, "no answer within 300 seconds")) is False
    assert any("status = 'failed'" in q for q, _ in db.sql)
    assert aichat.reply(Db([]), "ref") is False  # nothing waiting under that reference


def test_the_flyer_is_made_with_the_order_flyer_maker_clean_and_stamped():
    flyer = SimpleNamespace(html="<html><body>x</body></html>", video=b"clean", motion="a3", caption="cap", needs_photo=False, png=b"p")
    calls = {}

    def build_all(order, d, photo, **kw):
        calls["order"] = order
        return "done", [flyer]

    db = Db([(9, json.loads(json.dumps(aichat.clean_job(json.loads(BLOCK))))), ("Making it.\n\nMaking it now. Wait.",)])
    ok = aichat.make(db, "ref", build_all=build_all, own_photos=lambda o, p: [], animate=lambda html, motion=None: b"stamped-" + (motion or "").encode(), shrink=lambda v: v[:9])
    assert ok and calls["order"]["package"] == "animated-3"
    kinds = [q.split("values (%s, '")[1].split("'")[0] for q, _ in db.sql if q.startswith("insert into ai_files")]
    assert kinds == ["clean", "sample", "html", "motion", "caption"]
    stamped = [p for q, p in db.sql if "'sample'" in q][0]
    assert stamped[2] == b"stamped-a3"[:9] and "Making it now" not in [p for q, p in db.sql if "set status" in q][-1][1]


def test_no_photo_is_said_plainly_and_nothing_is_saved():
    flyer = SimpleNamespace(html="", video=None, motion="", caption="", needs_photo=True, png=None)
    db = Db([(9, aichat.clean_job(json.loads(BLOCK))), ("Making it.",)])
    assert not aichat.make(db, "ref", build_all=lambda o, d, p, **kw: ("needs_photo", [flyer]), own_photos=lambda o, p: [])
    assert not any(q.startswith("insert into ai_files") for q, _ in db.sql)
    assert "No photo passed" in [p for q, p in db.sql if "set status" in q][-1][1]


def test_the_workflow_hands_over_only_a_reference_and_the_app_starts_it_by_name():
    flow = (ROOT / ".github/workflows/ai-chat.yml").read_text()
    assert "REF: ${{ inputs.ref }}" in flow and '--ref "$REF"' in flow and "steps.answer.outputs.flyer == 'yes'" in flow
    assert "ai-chat.yml" in (ROOT / "web/lib/aiChat.js").read_text()
    assert f"HISTORY_TURNS = {aichat.HISTORY_TURNS}" in (ROOT / "leadfinder/aichat.py").read_text()
    assert f"MAX_TURNS = {aichat.HISTORY_TURNS}" in (ROOT / "web/lib/aiChatRules.js").read_text()
