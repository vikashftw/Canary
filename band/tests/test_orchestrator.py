import json

from bloodhound_band import contracts
from bloodhound_band.cli_bridge import CliBridge, RunResult
from bloodhound_band.orchestrator import LocalBus, render_transcript

RESOLUTION = {
    "findingId": "find_seed",
    "confirmed": True,
    "rootCause": "qty not multiplied into the line total",
    "fixDiff": "--- a\n+++ b\n@@\n-x\n+y\n",
    "regressionTestPath": "tests/regression/checkout_total.spec.ts",
    "verified": True,
    "status": "fixed",
}


def _bridge_returning(resolution):
    def runner(cmd, input_text=None, env=None, cwd=None, timeout=240.0):
        if any("cli.ts" in c for c in cmd):
            return RunResult(0, json.dumps(resolution), "")
        return RunResult(0, "", "")

    return CliBridge(env={}, runner=runner)


async def test_full_cascade_detect_triage_verify():
    bus = LocalBus(_bridge_returning(RESOLUTION))
    await bus.run_hunt("checkout")
    kinds = [contracts.message_kind(s.content) for s in bus.transcript]
    assert kinds == ["hunt", "finding", "resolution", "verdict"]
    verdict = bus.final_verdict()
    assert verdict is not None and verdict["verified"] is True
    # the room transcript renders cleanly
    assert "room transcript" in render_transcript(bus.transcript)


async def test_cascade_reports_unverified_fix():
    unverified = {**RESOLUTION, "verified": False, "status": "needs-human"}
    bus = LocalBus(_bridge_returning(unverified))
    await bus.run_hunt("checkout")
    verdict = bus.final_verdict()
    assert verdict is not None and verdict["verified"] is False


async def test_duplicate_short_circuits_before_verify():
    dup = {"kind": "duplicate", "findingId": "find_seed", "signature": "sig"}
    bus = LocalBus(_bridge_returning(dup))
    await bus.run_hunt("checkout")
    kinds = [contracts.message_kind(s.content) for s in bus.transcript]
    assert "resolution" not in kinds  # triage reported a duplicate, no Resolution
    assert bus.final_verdict() is None


async def test_bus_terminates_no_runaway_loop():
    bus = LocalBus(_bridge_returning(RESOLUTION), max_steps=20)
    await bus.run_hunt("checkout")
    # hunt + finding + resolution + verdict = 4 messages, well under the cap
    assert len(bus.transcript) == 4
