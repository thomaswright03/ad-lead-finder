"""The owner's Claude login switch (Settings > Usage, bot_settings key 'claude_login'; Thomas 2026-12-12):
the setup token by default, the Anthropic API key only when chosen AND the secret is there, and a Claude
process never sees both logins or any other secret."""

from __future__ import annotations

import pytest

from leadfinder import pins


class FakeDb:
    def __init__(self, value=None, fail=False):
        self.value, self.fail = value, fail

    def execute(self, sql, params=None):
        if self.fail:
            raise RuntimeError("connection lost")
        assert "bot_settings" in sql and params == ("claude_login",)
        return self

    def fetchone(self):
        return None if self.value is None else (self.value,)


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    for k in ("CLAUDE_LOGIN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "DATABASE_URL"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(pins, "_warned", set())


def test_the_setup_token_is_the_default_and_anything_odd_counts_as_it():
    assert pins.chosen(None) == "token"
    assert pins.chosen("") == "token"
    assert pins.chosen("apikey") == "token"
    assert pins.chosen(" API_KEY ") == "api_key"
    assert pins.load_login(FakeDb(None)) == "token"
    assert pins.load_login(FakeDb("garbage")) == "token"
    assert pins.load_login(FakeDb(fail=True)) == "token"  # a failed read never moves the job onto the paid key
    assert pins.load_login(FakeDb("api_key")) == "api_key"


def test_only_the_chosen_login_reaches_claude(monkeypatch):
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "tok\n en")
    monkeypatch.setenv("ANTHROPIC_API_KEY", " sk-ant-\nkey ")
    monkeypatch.setenv("DATABASE_URL", "postgres://secret")
    env = pins.claude_env()
    assert env["CLAUDE_CODE_OAUTH_TOKEN"] == "token"
    assert "ANTHROPIC_API_KEY" not in env and "DATABASE_URL" not in env
    pins.load_login(FakeDb("api_key"))
    env = pins.claude_env()
    assert env["ANTHROPIC_API_KEY"] == "sk-ant-key"
    assert "CLAUDE_CODE_OAUTH_TOKEN" not in env and "DATABASE_URL" not in env


def test_api_key_chosen_but_missing_stays_on_the_setup_token_and_says_so(monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "tok")
    monkeypatch.setenv("CLAUDE_LOGIN", "api_key")
    assert pins.login() == "token"
    assert pins.claude_env()["CLAUDE_CODE_OAUTH_TOKEN"] == "tok"
    assert "ANTHROPIC_API_KEY secret is missing" in capsys.readouterr().out


def test_the_token_never_falls_forward_to_the_paid_key_on_its_own(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-key")  # the secret is there, the switch says token
    env = pins.claude_env()
    assert "ANTHROPIC_API_KEY" not in env
    assert pins.has_login()  # but the run does count as having a Claude login


def test_the_pause_check_loads_the_choice_for_the_job(monkeypatch):
    from leadfinder import pause

    class Db(FakeDb):
        def execute(self, sql, params=None):
            self.last = params
            return self

        def fetchone(self):
            return ("api_key",) if self.last == ("claude_login",) else ("off",)

    assert pause.stop_if_paused(Db(), "a test job") is False
    import os

    assert os.environ["CLAUDE_LOGIN"] == "api_key"
