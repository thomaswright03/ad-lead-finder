"""The bot review of 2026-12-15: every conversation of that day read with Thomas's new view (the bot finds
who is interested, he calls and closes). He agreed to all nine fixes. Names are the businesses it happened to."""

import os

import pytest

from leadfinder import samples
from leadfinder import textbot as tb
from leadfinder.botprompts import SYSTEM, WARM_UP
from leadfinder.craigslist import NOT_FOR_US
from leadfinder.enrich import ALLOWED_CATEGORIES, BLOCKED_CATEGORIES, check_category
from leadfinder.filters import FilterConfig
from leadfinder.parse import Ad

ASK = "Hey, is this your Craigslist ad?"
SAMPLES = f"{samples.SAMPLES_TEXT}\n{tb.SAMPLES_SENT}"


def test_a_polite_no_after_the_samples_gets_no_question():
    """The UnSpa Skin Renewal Studio: "No thank you. I'm sure they are great for someone, they are not a fit
    for my brand" got "Totally fair ... What kind of posts have they responded to best?"."""
    texts = [("out", ASK), ("in", "Yes"), ("out", SAMPLES), ("in", "No thank you. I'm sure they are great for someone, they are not a fit for my brand. Thank you though")]
    r = tb.Reply(text="Totally fair, sounds like you know your clients really well. What kind of posts have they responded to best?")
    assert tb.stops_nudges(texts[-1][1], r) and tb.polite_no_question(texts, r)
    assert tb.without_questions(r.text) == "Totally fair, sounds like you know your clients really well."
    # Before anything was offered, a "we're good" answers one of our questions: the question stays.
    early = [("out", ASK), ("in", "No thanks, not looking for anything")]
    assert not tb.polite_no_question(early, tb.Reply(text="No problem. How long have you been in business?"))
    for prompt in (SYSTEM, WARM_UP):
        assert "A SOFT NO is a no too" in prompt and "how's that" not in prompt


def test_the_ad_picture_is_offered_as_a_photo_for_each_flyer():
    """Famous Whip Sales: "That's not our truck. You have a photo that you started the message with"."""
    site = [(b"site", "https://example.com/a.jpg")]
    got = samples.with_ad_photo(site, b"ad")
    assert got[0] == site[0] and [b for b, _ in got[1:]] == [b"ad"] * 3 and len({p for _, p in got}) == 4
    assert samples.with_ad_photo(site, None) == site


def test_realtors_massage_and_marketing_are_not_leads():
    """Heather Saline AZ Realtor, Cedar & Silk Massage, Tucson Web Design and Sell AZ were texted on 12-15."""
    for cat in (["Real estate agent"], ["Massage service"], ["Marketing agency"], ["Car dealership"]):
        assert check_category(cat, ALLOWED_CATEGORIES, BLOCKED_CATEGORIES, require_allowed=False) == "blocked business type", cat
    for kept in (["Plumbing service"], ["Day Spa"], ["Window cleaning service"]):
        assert check_category(kept, ALLOWED_CATEGORIES, BLOCKED_CATEGORIES, require_allowed=False) is None, kept
    cfg = FilterConfig()

    def ad(name):
        return Ad("1", "p", name, True, None, "", "", "", "", "", None, "", ["business"], [], [], "")

    for name in ("Heather Saline, AZ Realtor Limitless Real Estate", "Cedar & Silk Massage", "Tucson Web Design & SEO"):
        assert cfg.business_type_problem(ad(name)) == "blocked business type", name
    assert cfg.business_type_problem(ad("Murray Window Cleaning")) is None


def test_the_auto_sender_uses_the_same_not_for_us_list():
    with open(os.path.join(os.path.dirname(__file__), "..", "web", "lib", "autoKnow.js"), encoding="utf-8") as f:
        js = f.read()
    body = js.split("export const NOT_FOR_US =")[1].split("/i;")[0].strip().lstrip("/")
    assert body == NOT_FOR_US.pattern


def _db():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    return connect(url)


def test_in_a_real_run_answered_samples_held_samples_stuck_jobs_and_old_nos():
    """Needs a throwaway Postgres (CI starts one)."""
    db = _db()
    leads = []

    def lead_with(n, texts, campaign="fbad3"):
        phone = f"61756{n}{os.getpid() % 10000:04d}"
        lead = db.execute(
            "insert into leads (page_id, business, phone, owner, campaign) values (%s, 'Just Woodworks', %s, 'Thomas Wright', %s) returning id",
            (f"review-{n}-{os.getpid()}", phone, campaign),
        ).fetchone()[0]
        leads.append((lead, phone))
        db.execute("insert into lead_tags (lead_id, tag) values (%s, 'ai-outreach-eligible')", (lead,))
        db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into text_consents (phone, lead_id, wording, asked_by, intro, yes_at) values (%s, %s, %s, 'Thomas Wright', true, now())", (phone, lead, ASK))
        for d, b in texts:
            db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, %s, %s, %s)", (lead, phone, d, b, "delivered" if d == "out" else None))
        return lead, phone

    never = lambda *a, **k: pytest.fail("the AI must not be asked")  # noqa: E731
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'")

        # Given back to the bot (Just Woodworks): its samples text was held as a draft while a person had it.
        held, held_phone = lead_with(1, [("out", ASK), ("in", "Hi there. Yes it is.")])
        db.execute("insert into sample_jobs (lead_id, status, attempts) values (%s, 'sent', 1) on conflict (lead_id) do nothing", (held,))
        old = "Hey, it's Thomas. I made this flyer for you..."  # held in yesterday's words
        db.execute("""insert into bot_drafts (lead_id, kind, body, status, after) values (%s, 'samples', %s, 'draft', '{"sampleFlyers": true}')""", (held, old))
        done = tb.work(db, ask=lambda *a, **k: tb.Reply(text="ok"), check=lambda *a, **k: {}, phone=held_phone)
        assert done.get("samples_revived") == 1
        body, after = db.execute("select body, after from bot_drafts where lead_id = %s and kind = 'samples' and status = 'queued'", (held,)).fetchone()
        assert body == samples.SAMPLES_TEXT and after == {"sampleFlyers": True, "late": True}  # today's words, sent in their texting hours

        # Thomas, 2026-12-15 11:54 PM: Parker at Just Woodworks asked "Are you interested in a handmade table
        # currently?" and got the samples text at 11:43 PM. A question first goes to a person; nothing is sent.
        asked, asked_phone = lead_with(5, [("out", ASK), ("in", "I'm Parker, the owner and lead craftsman at Just Woodworks. Are you interested in a handmade table currently?")])
        db.execute("insert into sample_jobs (lead_id, status, attempts) values (%s, 'sent', 1) on conflict (lead_id) do nothing", (asked,))
        db.execute("""insert into bot_drafts (lead_id, kind, body, status, after) values (%s, 'samples', %s, 'draft', '{"sampleFlyers": true}')""", (asked, old))
        done = tb.work(db, ask=lambda *a, **k: tb.Reply(text="ok"), check=lambda *a, **k: {}, phone=asked_phone)
        assert not done.get("samples_revived") and done["handed_over"] == 1
        assert not db.execute("select 1 from bot_drafts where lead_id = %s and status = 'queued'", (asked,)).fetchone()
        assert db.execute("select 1 from lead_tags where lead_id = %s and tag = 'ai-needs-human'", (asked,)).fetchone()

        # A job that used up its tries (JMS Concrete): a person gets the lead; the made-up examples never go (Thomas, 2026-12-16).
        stuck, _ = lead_with(2, [("out", ASK), ("in", "Yes")])
        db.execute("insert into sample_jobs (lead_id, status, attempts) values (%s, 'waiting', %s) on conflict (lead_id) do nothing", (stuck, samples.MAX_ATTEMPTS))
        assert samples.give_up_stuck(db) >= 1
        assert not db.execute("select 1 from bot_drafts where lead_id = %s and kind = 'samples'", (stuck,)).fetchone()
        assert db.execute("select bot_hold from leads where id = %s", (stuck,)).fetchone()[0] == samples.NOT_MADE
        assert samples.give_up_stuck(db) == 0

        # Answered meanwhile (Eternal Beauty Aesthetic): their text is followed by ours, so nothing is asked.
        answered, answered_phone = lead_with(3, [("out", ASK), ("in", "Mucho gusto"), ("out", SAMPLES)])
        assert tb.work(db, ask=never, check=never, phone=answered_phone)["handed_over"] == 0
        assert not db.execute("select 1 from lead_tags where lead_id = %s and tag = 'ai-needs-human'", (answered,)).fetchone()

        # A no from before the fix (The Copper Phoenix): no nudge, the drip stops.
        no, no_phone = lead_with(
            4, [("out", ASK), ("in", "Yes it is"), ("out", "Mind if I send you a few examples?"), ("in", "I appreciate the offer but probably not at this time. Thank you though!")]
        )
        db.execute("insert into texts (lead_id, phone, direction, body, status) values (%s, %s, 'out', 'No worries, thanks for letting me know.', 'delivered')", (no, no_phone))
        db.execute("update texts set created_at = created_at - interval '30 hours' where lead_id = %s", (no,))
        done = tb.work(db, ask=never, check=never, phone=no_phone)
        assert done["nudges"] == 0 and done["nudges_skipped"] == 1
        assert db.execute("select 1 from lead_tags where lead_id = %s and tag = 'ai-followups-stopped'", (no,)).fetchone()
    finally:
        for lead, phone in leads:
            db.execute("delete from sample_jobs where lead_id = %s", (lead,))
            db.execute("delete from leads where id = %s", (lead,))
            db.execute("delete from text_consents where phone = %s", (phone,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()
