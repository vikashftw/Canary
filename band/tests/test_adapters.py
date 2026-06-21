import json
from datetime import datetime, timezone

from band.core.types import PlatformMessage
from band.testing.fake_tools import FakeAgentTools

from bloodhound_band import config, contracts
from bloodhound_band.adapters import DetectionAdapter, TriageAdapter, VerifyAdapter
from bloodhound_band.cli_bridge import CliBridge, RunResult

FINDING = {
    "id": "find_seed",
    "timestamp": "2026-06-21T00:00:00Z",
    "source": "browser-agent",
    "area": "checkout",
    "expected": "Total == sum(lineTotals)",
    "observed": "Total shows $26",
    "reproSteps": ["add p1", "add p1"],
}
RESOLUTION = {
    "findingId": "find_seed",
    "confirmed": True,
    "rootCause": "qty not multiplied",
    "fixDiff": "--- a\n+++ b\n@@\n-x\n+y\n",
    "regressionTestPath": "tests/regression/checkout_total.spec.ts",
    "verified": True,
    "status": "fixed",
}


def _msg(content: str, sender: str = "human") -> PlatformMessage:
    return PlatformMessage(
        id="m",
        room_id="r",
        content=content,
        sender_id=sender,
        sender_type="user",
        sender_name=sender,
        message_type="message",
        metadata={},
        created_at=datetime.now(timezone.utc),
    )


async def _deliver(adapter, content: str) -> FakeAgentTools:
    tools = FakeAgentTools()
    await adapter.on_message(
        _msg(content), tools, None, None, None, is_session_bootstrap=False, room_id="r"
    )
    return tools


def _resolution_runner(resolution):
    def runner(cmd, input_text=None, env=None, cwd=None, timeout=240.0):
        if any("cli.ts" in c for c in cmd):
            return RunResult(0, json.dumps(resolution), "")
        return RunResult(0, "", "")

    return runner


async def test_scout_files_finding_and_mentions_triage():
    tools = await _deliver(DetectionAdapter(CliBridge(env={})), contracts.hunt_message("checkout"))
    assert len(tools.messages_sent) == 1
    sent = tools.messages_sent[0]
    assert contracts.message_kind(sent["content"]) == "finding"
    assert config.TRIAGE.name in sent["mentions"]


async def test_scout_ignores_non_hunt_messages():
    tools = await _deliver(
        DetectionAdapter(CliBridge(env={})), contracts.resolution_message(RESOLUTION)
    )
    tools.assert_no_messages_sent()


async def test_triage_emits_resolution_and_mentions_verify():
    adapter = TriageAdapter(CliBridge(env={}, runner=_resolution_runner(RESOLUTION)))
    tools = await _deliver(adapter, contracts.finding_message(FINDING))
    res_msgs = [
        m for m in tools.messages_sent if contracts.message_kind(m["content"]) == "resolution"
    ]
    assert len(res_msgs) == 1
    assert config.VERIFY.name in res_msgs[0]["mentions"]


async def test_triage_reports_duplicate_without_resolution():
    dup = {"kind": "duplicate", "findingId": "find_seed", "signature": "sig"}
    adapter = TriageAdapter(CliBridge(env={}, runner=_resolution_runner(dup)))
    tools = await _deliver(adapter, contracts.finding_message(FINDING))
    assert not any(
        contracts.message_kind(m["content"]) == "resolution" for m in tools.messages_sent
    )
    assert any("duplicate" in m["content"] for m in tools.messages_sent)


async def test_verify_reports_verified_verdict():
    tools = await _deliver(
        VerifyAdapter(CliBridge(env={})), contracts.resolution_message(RESOLUTION)
    )
    verdict = contracts.parse_verdict(tools.messages_sent[0]["content"])
    assert verdict["verified"] is True
    assert config.SCOUT.name in tools.messages_sent[0]["mentions"]


async def test_verify_reports_unverified_when_flag_false():
    unverified = {**RESOLUTION, "verified": False, "status": "needs-human"}
    tools = await _deliver(
        VerifyAdapter(CliBridge(env={})), contracts.resolution_message(unverified)
    )
    verdict = contracts.parse_verdict(tools.messages_sent[0]["content"])
    assert verdict["verified"] is False
