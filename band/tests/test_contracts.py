from bloodhound_band import contracts

FINDING = {
    "id": "find_x",
    "timestamp": "2026-06-21T00:00:00Z",
    "source": "browser-agent",
    "area": "checkout",
    "expected": "Total == sum(lineTotals)",
    "observed": "Total shows $26",
    "reproSteps": ["add p1", "add p1"],
}
RESOLUTION = {
    "findingId": "find_x",
    "confirmed": True,
    "rootCause": "qty not multiplied into the line total",
    "fixDiff": "--- a\n+++ b\n@@\n-x\n+y\n",
    "regressionTestPath": "tests/regression/checkout_total.spec.ts",
    "verified": True,
    "status": "fixed",
}


def test_finding_roundtrip():
    m = contracts.finding_message(FINDING)
    assert contracts.message_kind(m) == "finding"
    assert contracts.parse_finding(m) == FINDING
    assert contracts.parse_resolution(m) is None  # wrong kind


def test_resolution_roundtrip_and_marker():
    m = contracts.resolution_message(RESOLUTION)
    assert contracts.message_kind(m) == "resolution"
    assert contracts.parse_resolution(m) == RESOLUTION
    first_line = m.splitlines()[0]
    assert (
        "finding=find_x" in first_line
        and "status=fixed" in first_line
        and "verified=true" in first_line
    )


def test_hunt_and_verdict_roundtrip():
    assert contracts.parse_hunt(contracts.hunt_message("checkout")) == {"area": "checkout"}
    v = contracts.verdict_message("find_x", True, "all good")
    parsed = contracts.parse_verdict(v)
    assert (
        parsed["findingId"] == "find_x"
        and parsed["verified"] is True
        and parsed["summary"] == "all good"
    )


def test_rejects_malformed_or_foreign():
    assert contracts.parse_finding("BLOODHOUND finding id=x\nnot-json") is None
    assert contracts.parse_resolution("BLOODHOUND resolution\n{}") is None  # not a Resolution
    assert contracts.message_kind("just a chat message") is None
    assert contracts.parse_finding(contracts.resolution_message(RESOLUTION)) is None


def test_validators():
    assert contracts.is_finding(FINDING)
    assert not contracts.is_finding({"id": "x"})
    assert contracts.is_resolution(RESOLUTION)
    assert not contracts.is_resolution({**RESOLUTION, "status": "bogus"})
