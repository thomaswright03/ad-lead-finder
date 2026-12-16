"""leadfinder/loadsample.py: a hand-made flyer is stored as the lead's sample, and only that one number."""

import gzip
import json

from leadfinder import loadsample


class FakeDb:
    def __init__(self, lead_id):
        self.lead_id, self.calls = lead_id, []

    def execute(self, sql, params=()):
        self.calls.append((sql, params))

        class R:
            def fetchone(_self):
                return (self.lead_id,) if self.lead_id else None

        return R()


def bundle(tmp_path):
    (tmp_path / "manifest.json").write_text(json.dumps({"phone": "(208) 449-7763", "motion": "a3"}))
    (tmp_path / "flyer.html").write_text("<html>flyer</html>")
    (tmp_path / "sample.mp4").write_bytes(b"video")
    (tmp_path / "caption.txt").write_text("caption\n")
    return tmp_path


def test_stores_sample_for_the_lead_with_that_number(tmp_path):
    db = FakeDb(7)
    assert loadsample.load(db, bundle(tmp_path))
    find, delete, insert = db.calls
    assert find[1] == ("2084497763",)
    assert delete[1] == (7, 1)  # only sample 1 is replaced
    _, (lead, n, video, clean, motion, caption) = insert
    assert (lead, n, video, motion, caption) == (7, 1, b"video", "a3", "caption")
    assert gzip.decompress(clean) == b"<html>flyer</html>"


def test_no_lead_means_nothing_stored(tmp_path):
    db = FakeDb(None)
    assert not loadsample.load(db, bundle(tmp_path))
    assert len(db.calls) == 1
