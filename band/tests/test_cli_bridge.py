import json

import pytest

from bloodhound_band.cli_bridge import CliBridge, CliError, RunResult

RESOLUTION = {
    "findingId": "find_x",
    "confirmed": True,
    "rootCause": "qty not multiplied",
    "fixDiff": "--- a\n+++ b\n@@\n-x\n+y\n",
    "regressionTestPath": "tests/regression/checkout_total.spec.ts",
    "verified": True,
    "status": "fixed",
}


def runner_returning(stdout: str, code: int = 0):
    def runner(cmd, input_text=None, env=None, cwd=None, timeout=240.0):
        return RunResult(code, stdout, "" if code == 0 else "boom")

    return runner


def test_detect_reads_the_seed_fixture():
    # No live explore -> reads the real repo's fixtures/sample-finding.json.
    finding = CliBridge(env={}).detect("checkout")
    assert finding["area"] == "checkout"
    assert isinstance(finding["id"], str) and finding["id"]


def test_triage_parses_resolution():
    bridge = CliBridge(env={}, runner=runner_returning(json.dumps(RESOLUTION)))
    assert bridge.triage({"id": "find_x"})["status"] == "fixed"


def test_triage_raises_on_nonzero_exit():
    bridge = CliBridge(env={}, runner=runner_returning("", code=1))
    with pytest.raises(CliError):
        bridge.triage({"id": "find_x"})


def test_triage_surfaces_duplicate():
    dup = {"kind": "duplicate", "findingId": "find_x", "signature": "sig_abc"}
    bridge = CliBridge(env={}, runner=runner_returning(json.dumps(dup)))
    result = bridge.triage({"id": "find_x"})
    assert result["_duplicate"] is True


def test_verify_offline_trusts_engine_flag():
    bridge = CliBridge(env={})  # no APP_URL
    assert bridge.verify({"verified": True}) is True
    assert bridge.verify({"verified": False}) is False


def test_verify_live_runs_browserbase_and_uses_exit_code():
    seen = {}

    def runner(cmd, input_text=None, env=None, cwd=None, timeout=240.0):
        seen["cmd"] = cmd
        return RunResult(0, "", "")

    bridge = CliBridge(env={"APP_URL": "https://x.example"}, runner=runner)
    assert bridge.verify({"verified": False, "regressionTestPath": "p.spec.ts"}) is True
    assert "explorer/verify.ts" in seen["cmd"]
