"""The email bot (leadfinder/emailbot.py): answers a lead's reply to our email."""

import os
import re

import pytest

from leadfinder import emailbot as eb


def test_an_email_answer_is_read_and_checked():
    ok = eb.read_email("<email>Thanks for writing back.\n\nOrder at https://wrightaisolutions.org/order with your promo code.\n\nThomas</email>")
    assert ok.body and ok.body.endswith("Thomas") and "\n\n" in ok.body
    assert eb.read_email("STOP").handoff == "STOP"
    assert eb.read_email("HANDOFF: they want a call.").handoff == "they want a call"
    assert eb.read_email("Sure thing!").handoff == "the bot gave no usable answer"
    # The same limits as a text: other links, prices off the list, promises.
    assert "link to" in eb.read_email("<email>See https://example.com</email>").handoff
    assert "price" in eb.read_email("<email>It's $5.</email>").handoff
    assert "promises" in eb.read_email("<email>Guaranteed more calls.</email>").handoff
    # Longer than a text is fine, up to its own limit.
    assert eb.read_email(f"<email>{'Fine words here. ' * 40}</email>").body
    assert "too long" in eb.read_email(f"<email>{'x' * (eb.MAX_LEN + 1)}</email>").handoff


def test_the_email_instructions_carry_the_prices_code_and_order_form():
    text = eb.email_instructions("Ace Fence", code="MIKE10")
    assert "MIKE10" in text and "/order" in text and "Ace Fence" in text
    assert not re.search(r"\{[a-z_0-9]+\}", text), "a placeholder was left unfilled"


def test_a_reply_to_a_reply_keeps_one_re():
    assert eb.re_subject("The flyers we talked about") == "Re: The flyers we talked about"
    assert eb.re_subject("RE: hi") == "RE: hi"
    assert eb.re_subject("") == "Re: Your flyer"


def test_a_lawyer_or_too_many_rounds_goes_to_a_person():
    never = lambda *a, **k: pytest.fail("Claude must not be asked")  # noqa: E731
    assert eb.decide_email("Ace", [("out", "Hi"), ("in", "My lawyer will call you")], ask=never).handoff
    many = [("out", "x"), ("in", "y")] * (eb.MAX_BOT_EMAILS + 1)
    assert "emails answered" in eb.decide_email("Ace", many, ask=never).handoff


def test_a_waiting_reply_gets_a_draft_and_stop_unsubscribes():
    """Needs a throwaway Postgres: TEST_DATABASE_URL=postgresql://... pytest (CI starts one)."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    lead = None
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'drafts') on conflict (key) do update set value = 'drafts'")
        addr = f"owner-{os.getpid()}@acefence.test"
        lead = db.execute("insert into leads (page_id, business, email) values (%s, 'Ace Fence', %s) returning id", (f"email-{os.getpid()}", addr)).fetchone()[0]
        ours = "Hi\n--\nWright AI Solutions, 1 Main St"
        db.execute("insert into emails (lead_id, address, subject, body, status) values (%s, %s, 'The flyers we talked about', %s, 'sent')", (lead, addr, ours))
        db.execute("insert into emails (lead_id, address, direction, subject, body, status) values (%s, %s, 'in', 'Re: The flyers we talked about', 'How much?', 'received')", (lead, addr))
        seen = []

        def ask(business, emails, **about):
            seen.append(emails)
            return eb.EmailReply(body="It's $19.19 with your promo code.\n\nThomas")

        done = eb.work_emails(db, ask=ask)
        assert done["emails"] == 1
        assert seen[0] == [("out", "Hi"), ("in", "How much?")]  # our footer is not shown to Claude
        row = db.execute("select subject, status, sent_by from emails where lead_id = %s and direction = 'out' order by id desc limit 1", (lead,)).fetchone()
        assert row == ("Re: The flyers we talked about", "draft", "Bot")
        assert eb.work_emails(db, ask=ask)["emails"] == 0  # answered: nothing more to write
        # They write again and ask to stop: no draft, and the address is never emailed again.
        db.execute("insert into emails (lead_id, address, direction, subject, body, status) values (%s, %s, 'in', 'Re', 'please stop', 'received')", (lead, addr))
        assert eb.work_emails(db, ask=lambda *a, **k: eb.EmailReply(handoff="STOP"))["emails_stopped"] == 1
        assert db.execute("select 1 from email_optouts where address = %s", (addr,)).fetchone()
        assert eb.work_emails(db, ask=ask)["emails"] == 0
    finally:
        if lead:
            db.execute("delete from email_optouts where address like 'owner-%%@acefence.test'")
            db.execute("delete from leads where id = %s", (lead,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()


def test_an_order_by_email_is_read_and_goes_to_the_address_they_write_from():
    order = '<order>{"package": "animated", "service": "pool cleaning", "priceInfo": "", "deal": "$99 first clean", "email": "", "website": "", "flyerPhone": "yes", "notes": ""}</order>'
    r = eb.read_email(order, address="owner@acefence.com")
    assert r.order and r.order["email"] == "owner@acefence.com" and r.order["package"] == "animated"
    assert "flyer type" in eb.read_email('<order>{"package": "basic", "service": "x"}</order>', address="a@b.com").handoff
    text = eb.order_email("Ace Fence", r.order, "20261210-abc", "MIKE10")
    assert "/pay/20261210-abc" in text and "MIKE10" in text and "owner@acefence.com" in text
    assert "https://" in text and "$" in text
    assert "TAKING AN ORDER BY EMAIL" in eb.email_instructions("Ace", code="MIKE10", phone="602-555-0100")
    assert "602-555-0100" in eb.email_instructions("Ace", code="MIKE10", phone="602-555-0100")


def test_an_email_order_becomes_an_unpaid_order_with_a_pay_link_email_and_a_paid_one_follows():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL not set")
    from leadfinder.pgstore import connect

    db = connect(url)
    lead = None
    try:
        db.execute("insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'")
        addr = f"order-{os.getpid()}@acefence.test"
        lead = db.execute("insert into leads (page_id, business, email, phone) values (%s, 'Ace Fence', %s, '602-555-0100') returning id", (f"email-order-{os.getpid()}", addr)).fetchone()[0]
        db.execute("insert into emails (lead_id, address, subject, body, status) values (%s, %s, 'The flyers we talked about', 'Hi', 'sent')", (lead, addr))
        db.execute("insert into emails (lead_id, address, direction, subject, body, status) values (%s, %s, 'in', 'Re: The flyers', 'Animated, one please', 'received')", (lead, addr))
        seen = {}

        def ask(business, emails, **about):
            seen.update(about)
            return eb.read_email('<order>{"package": "animated", "service": "fence repair", "email": ""}</order>', address=about["address"])

        assert eb.work_emails(db, ask=ask)["email_orders"] == 1
        assert seen["phone"] == "602-555-0100" and seen["address"] == addr
        oid, data = db.execute("select id, data from orders where data->>'leadId' = %s", (str(lead),)).fetchone()
        assert data["source"] == "email" and data["email"] == addr and data["status"] == "unpaid"
        subject, body, status = db.execute("select subject, body, status from emails where lead_id = %s and direction = 'out' order by id desc limit 1", (lead,)).fetchone()
        assert subject == "Re: The flyers" and f"/pay/{oid}" in body and status == "queued"
        assert db.execute("select 1 from lead_tags where lead_id = %s and tag = 'ai-order-link-sent'", (lead,)).fetchone()
        # Paid: one confirmation email, once.
        db.execute("update orders set status = 'paid' where id = %s", (oid,))
        assert eb.work_emails(db, ask=ask)["email_paid"] == 1
        assert "Payment received" in db.execute("select body from emails where lead_id = %s order by id desc limit 1", (lead,)).fetchone()[0]
        assert eb.work_emails(db, ask=ask)["email_paid"] == 0
    finally:
        if lead:
            db.execute("delete from orders where data->>'leadId' = %s", (str(lead),))
            db.execute("delete from leads where id = %s", (lead,))
        db.execute("insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'")
        db.close()
