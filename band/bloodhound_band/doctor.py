"""Preflight diagnostics — `python -m bloodhound_band.run --doctor`.

Read-only. Reports what's ready for the offline simulator vs a live Band run, with
a remediation hint per check. Mirrors codeband's `cb doctor`; no side effects.
"""

from __future__ import annotations

import shutil
from dataclasses import dataclass

from bloodhound_band import config

_OK, _WARN, _FAIL = "OK", "WARN", "FAIL"


@dataclass(frozen=True)
class Check:
    name: str
    level: str  # _OK | _WARN | _FAIL
    detail: str


def run_checks() -> list[Check]:
    checks: list[Check] = []

    # band-sdk importable (required for everything)
    try:
        import band  # noqa: F401
        import thenvoi_rest  # noqa: F401

        checks.append(Check("band-sdk", _OK, "band + thenvoi_rest import"))
    except Exception as e:  # pragma: no cover - exercised only when uninstalled
        checks.append(Check("band-sdk", _FAIL, f"pip install -e band/  ({e})"))

    # engine CLI present (Triage shells out to it)
    cli = config.REPO_ROOT / "src" / "cli.ts"
    checks.append(
        Check(
            "engine CLI",
            _OK if cli.exists() else _FAIL,
            str(cli) if cli.exists() else f"missing {cli}",
        )
    )

    # verify oracle present (Verify shells out to it; degrades to the engine flag)
    verify = config.REPO_ROOT / "explorer" / "verify.ts"
    checks.append(
        Check(
            "verify oracle",
            _OK if verify.exists() else _WARN,
            str(verify)
            if verify.exists()
            else "explorer/verify.ts missing (verify falls back to the engine flag)",
        )
    )

    # npx/node (needed to actually shell out to the TS CLIs; offline tests don't need it)
    npx = shutil.which("npx")
    checks.append(
        Check("npx (node)", _OK if npx else _WARN, npx or "install Node >=20 to run the TS CLIs")
    )

    # live: human key + provisioned agents
    key = config.band_api_key()
    checks.append(
        Check(
            "BAND_API_KEY",
            _OK if key else _WARN,
            "set"
            if key
            else "unset -> offline simulator only (get one at https://platform.band.ai)",
        )
    )
    creds = config.load_agent_creds()
    have = [r.key for r in config.ROLE_ORDER if r.key in creds]
    full = len(have) == len(config.ROLE_ORDER)
    checks.append(
        Check(
            "agent creds",
            _OK if full else _WARN,
            f"{len(have)}/{len(config.ROLE_ORDER)} roles provisioned"
            + ("" if full else " -> run `python -m bloodhound_band.setup_agents`"),
        )
    )
    return checks


def _ready(checks: list[Check]) -> tuple[bool, bool]:
    by_name = {c.name: c for c in checks}
    offline = all(by_name[n].level == _OK for n in ("band-sdk", "engine CLI", "npx (node)"))
    live = offline and all(by_name[n].level == _OK for n in ("BAND_API_KEY", "agent creds"))
    return offline, live


def render(checks: list[Check]) -> str:
    icon = {_OK: "✓", _WARN: "•", _FAIL: "✗"}
    lines = ["", "Bloodhound × Band — doctor", "-" * 48]
    for c in checks:
        lines.append(f"  {icon[c.level]} {c.name:<14} {c.detail}")
    offline, live = _ready(checks)
    lines.append("-" * 48)
    lines.append(f"  offline simulator (run --offline): {'READY' if offline else 'not ready'}")
    lines.append(
        f"  live on Band (--agent/--kickoff):  {'READY' if live else 'needs the • / ✗ items above'}"
    )
    return "\n".join(lines)


def main() -> int:
    checks = run_checks()
    print(render(checks))
    return 1 if any(c.level == _FAIL for c in checks) else 0


if __name__ == "__main__":
    raise SystemExit(main())
