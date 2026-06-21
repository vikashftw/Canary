from bloodhound_band import doctor


def test_checks_cover_offline_and_live_dimensions():
    names = {c.name for c in doctor.run_checks()}
    assert {"band-sdk", "engine CLI", "BAND_API_KEY", "agent creds"} <= names


def test_band_sdk_and_engine_cli_are_ok_in_this_repo():
    by_name = {c.name: c for c in doctor.run_checks()}
    # band-sdk is installed for the test run, and the engine CLI ships in this repo.
    assert by_name["band-sdk"].level == "OK"
    assert by_name["engine CLI"].level == "OK"


def test_band_api_key_warns_when_unset(monkeypatch):
    monkeypatch.delenv("BAND_API_KEY", raising=False)
    by_name = {c.name: c for c in doctor.run_checks()}
    assert by_name["BAND_API_KEY"].level == "WARN"


def test_render_and_exit_code(monkeypatch):
    monkeypatch.delenv("BAND_API_KEY", raising=False)
    checks = doctor.run_checks()
    out = doctor.render(checks)
    assert "offline simulator" in out and "live on Band" in out
    # No FAIL expected in this repo (band-sdk + engine CLI present) -> exit 0.
    assert doctor.main() == 0
