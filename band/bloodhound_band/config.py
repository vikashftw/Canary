"""Roster, paths, and env knobs for the Bloodhound x Band integration.

The three oracles as Band agents (the "roster"), where the repo lives (so the
adapters can shell out to the TS CLIs), and the env-gated live/offline switch.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# `band/` sits at the repo root next to `src/`, `explorer/`, `web/`.
BAND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BAND_DIR.parent


@dataclass(frozen=True)
class Role:
    """One Bloodhound oracle, as a Band agent."""

    key: str  # cli selector / agent_config key, e.g. "scout"
    name: str  # Band display name AND @mention handle, e.g. "Bloodhound-Scout"
    description: str  # Band agent description (kept <= 500 chars, Band's limit)


SCOUT = Role(
    key="scout",
    name="Bloodhound-Scout",
    description=(
        "Bloodhound detection oracle. Drives the checkout UI (Browserbase) against "
        "an explicit invariant (cart total == sum of line totals) and files a "
        "Finding when it breaks, then hands the Finding to Bloodhound-Triage."
    ),
)
TRIAGE = Role(
    key="triage",
    name="Bloodhound-Triage",
    description=(
        "Bloodhound triage/fix engine. Dedups, pulls the Sentry trace, judges + "
        "root-causes, generates the fix and a regression test, and emits a "
        "Resolution, then hands it to Bloodhound-Verify."
    ),
)
VERIFY = Role(
    key="verify",
    name="Bloodhound-Verify",
    description=(
        "Bloodhound verify oracle. Re-runs the regression test on Browserbase "
        "against the live app and reports whether the fix actually holds."
    ),
)

ROLE_ORDER: tuple[Role, ...] = (SCOUT, TRIAGE, VERIFY)
ROLES: dict[str, Role] = {r.key: r for r in ROLE_ORDER}


def band_api_key() -> str | None:
    """The human Band API key (from https://platform.band.ai), or None offline."""
    return os.environ.get("BAND_API_KEY") or None


def rest_url() -> str:
    return os.environ.get("BAND_REST_URL", "https://app.band.ai")


def ws_url() -> str:
    return os.environ.get("BAND_WS_URL", "wss://app.band.ai/api/v1/socket/websocket")


def agent_config_path() -> Path:
    """Where `setup_agents` writes per-agent (agent_id, api_key) — gitignored."""
    return BAND_DIR / "agent_config.yaml"


def live_explore_enabled() -> bool:
    """True => Scout shells the real Browserbase explorer; else the seed Finding."""
    return os.environ.get("BLOODHOUND_BAND_LIVE_EXPLORE", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def load_agent_creds() -> dict[str, tuple[str, str]]:
    """role_key -> (agent_id, api_key) from agent_config.yaml, or {} when absent.

    Env vars BAND_AGENT_<ROLE>_ID / _KEY override the file (handy for Docker / CI).
    """
    import yaml

    out: dict[str, tuple[str, str]] = {}
    path = agent_config_path()
    if path.exists():
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        for key, creds in (data.get("agents") or {}).items():
            if isinstance(creds, dict) and creds.get("agent_id") and creds.get("api_key"):
                out[key] = (str(creds["agent_id"]), str(creds["api_key"]))
    for role in ROLE_ORDER:
        env_id = os.environ.get(f"BAND_AGENT_{role.key.upper()}_ID")
        env_key = os.environ.get(f"BAND_AGENT_{role.key.upper()}_KEY")
        if env_id and env_key:
            out[role.key] = (env_id, env_key)
    return out


def save_agent_creds(creds: dict[str, tuple[str, str]]) -> None:
    """Persist role_key -> (agent_id, api_key) to agent_config.yaml (gitignored)."""
    import yaml

    data = {
        "agents": {
            key: {"agent_id": agent_id, "api_key": api_key}
            for key, (agent_id, api_key) in creds.items()
        }
    }
    agent_config_path().write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
