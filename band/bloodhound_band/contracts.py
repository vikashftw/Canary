"""Room message envelopes + light validation for the Bloodhound contracts.

Agents pass the FROZEN `Finding` / `Resolution` shapes (defined authoritatively in
`src/contracts/` and validated there by the engine CLI) through Band room messages.
Each message is a one-line marker the receiver routes on, plus a JSON body:

    BLOODHOUND finding id=<id>
    {<finding json>}

    BLOODHOUND resolution finding=<fid> status=<status> verified=<bool>
    {<resolution json>}

    BLOODHOUND hunt area=<area>
    BLOODHOUND verdict finding=<fid> verified=<bool>
    <human summary>

Validation here is intentionally light — the engine CLI is the source of truth;
this just guards against routing a malformed body.
"""

from __future__ import annotations

import json
from typing import Any

PREFIX = "BLOODHOUND"

_RESOLUTION_STATUSES = {"fixed", "rejected-false-positive", "needs-human"}


# --- light contract guards (mirror src/contracts isFinding/isResolution) ------


def is_finding(d: Any) -> bool:
    return (
        isinstance(d, dict)
        and all(isinstance(d.get(k), str) for k in ("id", "area", "expected", "observed"))
        and isinstance(d.get("reproSteps"), list)
    )


def is_resolution(d: Any) -> bool:
    return (
        isinstance(d, dict)
        and isinstance(d.get("findingId"), str)
        and isinstance(d.get("confirmed"), bool)
        and isinstance(d.get("rootCause"), str)
        and isinstance(d.get("fixDiff"), str)
        and isinstance(d.get("regressionTestPath"), str)
        and isinstance(d.get("verified"), bool)
        and d.get("status") in _RESOLUTION_STATUSES
    )


# --- envelope helpers ---------------------------------------------------------


def _split(content: str) -> tuple[str, str]:
    """First (marker) line, and the body after the first newline."""
    line, _, body = content.partition("\n")
    return line.strip(), body.strip()


def _kv(line: str, key: str) -> str | None:
    """Pull a `key=value` token out of a marker line (value has no spaces)."""
    for tok in line.split():
        if tok.startswith(f"{key}="):
            return tok[len(key) + 1 :]
    return None


def message_kind(content: str) -> str | None:
    """`hunt` | `finding` | `resolution` | `verdict` | None."""
    line, _ = _split(content)
    parts = line.split()
    if len(parts) >= 2 and parts[0] == PREFIX:
        return parts[1]
    return None


def hunt_message(area: str = "checkout") -> str:
    return f"{PREFIX} hunt area={area}\nHunt the {area} surface for silent invariant breaks."


def parse_hunt(content: str) -> dict | None:
    if message_kind(content) != "hunt":
        return None
    line, _ = _split(content)
    return {"area": _kv(line, "area") or "checkout"}


def finding_message(finding: dict) -> str:
    return f"{PREFIX} finding id={finding.get('id', '?')}\n{json.dumps(finding)}"


def parse_finding(content: str) -> dict | None:
    if message_kind(content) != "finding":
        return None
    _, body = _split(content)
    try:
        d = json.loads(body)
    except (ValueError, TypeError):
        return None
    return d if is_finding(d) else None


def resolution_message(resolution: dict) -> str:
    fid = resolution.get("findingId", "?")
    status = resolution.get("status", "?")
    verified = "true" if resolution.get("verified") else "false"
    return (
        f"{PREFIX} resolution finding={fid} status={status} verified={verified}\n"
        f"{json.dumps(resolution)}"
    )


def parse_resolution(content: str) -> dict | None:
    if message_kind(content) != "resolution":
        return None
    _, body = _split(content)
    try:
        d = json.loads(body)
    except (ValueError, TypeError):
        return None
    return d if is_resolution(d) else None


def verdict_message(finding_id: str, verified: bool, summary: str) -> str:
    v = "true" if verified else "false"
    return f"{PREFIX} verdict finding={finding_id} verified={v}\n{summary}"


def parse_verdict(content: str) -> dict | None:
    if message_kind(content) != "verdict":
        return None
    line, body = _split(content)
    return {
        "findingId": _kv(line, "finding") or "?",
        "verified": (_kv(line, "verified") or "false") == "true",
        "summary": body,
    }
