"""Files both apps need, kept identical: shared/statusCore.js."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_status_core_copies_are_exact():
    core = (ROOT / "shared" / "statusCore.js").read_text()
    for app in ("web", "site"):
        text = (ROOT / app / "lib" / "statusCore.js").read_text()
        assert text.endswith(core), f"{app}/lib/statusCore.js is out of date: run node scripts/sync-shared.mjs"


def test_status_view_copies_are_exact():
    view = (ROOT / "shared" / "StatusView.js").read_text()
    for path in ("web/components/StatusView.js", "site/app/admin/StatusView.js"):
        assert (ROOT / path).read_text().endswith(view), f"{path} is out of date: run node scripts/sync-shared.mjs"


def test_lint_config_copies_are_exact():
    lint = (ROOT / "shared" / "eslint.config.mjs").read_text()
    for app in ("web", "site"):
        assert (ROOT / app / "eslint.config.mjs").read_text().endswith(lint)


def test_area_codes_copy_is_exact():
    import json

    codes = json.loads((ROOT / "area-codes.json").read_text())["call_area_codes"]
    copy = (ROOT / "web" / "lib" / "areaCodes.js").read_text()
    assert f"export const CALL_AREA_CODES = {json.dumps(codes, separators=(',', ':'))};" in copy, "web/lib/areaCodes.js is out of date: run node scripts/sync-shared.mjs"


def test_urls_and_dispatch_copies_are_exact():
    for name in ("urls.js", "dispatch.js", "videoResponse.js", "dbRetry.js"):
        text = (ROOT / "shared" / name).read_text()
        for app in ("web", "site"):
            assert (ROOT / app / "lib" / name).read_text().endswith(text), f"{app}/lib/{name} is out of date: run node scripts/sync-shared.mjs"
