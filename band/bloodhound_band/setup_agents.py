"""Provision the three Bloodhound agents on the Band platform.

    BAND_API_KEY=band_u_... python -m bloodhound_band.setup_agents

Registers Bloodhound-Scout / -Triage / -Verify (reusing matching ones already on
the platform), and writes per-agent (agent_id, api_key) to band/agent_config.yaml
(gitignored). Mirrors codeband's `cb setup-agents` against the same REST surface
(`human_api_agents.{list,register,delete}_my_agent`).
"""

from __future__ import annotations

import asyncio
import logging

from bloodhound_band import config

logger = logging.getLogger(__name__)


async def register_all() -> dict[str, tuple[str, str]]:
    api_key = config.band_api_key()
    if not api_key:
        raise SystemExit(
            "BAND_API_KEY is required to provision agents — get one at "
            "https://platform.band.ai, then re-run."
        )

    from thenvoi_rest import AsyncRestClient
    from thenvoi_rest.types import AgentRegisterRequest

    client = AsyncRestClient(api_key=api_key, base_url=config.rest_url())
    existing = config.load_agent_creds()

    try:
        resp = await client.human_api_agents.list_my_agents()
        platform = {a.name: a for a in (resp.data or [])}
    except Exception as e:  # offline / rate-limited — register fresh
        logger.warning("could not list existing agents (%s) — registering fresh", e)
        platform = {}

    creds: dict[str, tuple[str, str]] = {}
    for role in config.ROLE_ORDER:
        local = existing.get(role.key)
        on_platform = platform.get(role.name)

        # Reuse only when the locally-stored id matches the platform agent (so the
        # stored api_key is still valid). Otherwise (re)register to get fresh creds.
        if local and on_platform is not None and on_platform.id == local[0]:
            creds[role.key] = local
            logger.info("reusing %s (%s)", role.name, local[0])
            continue

        if on_platform is not None:
            try:
                await client.human_api_agents.delete_my_agent(on_platform.id, force=True)
            except Exception as e:
                logger.warning("could not delete stale %s: %s", role.name, e)

        reg = await client.human_api_agents.register_my_agent(
            agent=AgentRegisterRequest(name=role.name, description=role.description)
        )
        creds[role.key] = (reg.data.agent.id, reg.data.credentials.api_key)
        logger.info("registered %s (%s)", role.name, reg.data.agent.id)

    config.save_agent_creds(creds)
    return creds


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    creds = asyncio.run(register_all())
    print(f"\n{len(creds)} Bloodhound agents ready -> {config.agent_config_path()}")
    for key in creds:
        print(f"  - {config.ROLES[key].name}")
    print("\nNext: run each agent (separate shells/containers), then kick off a hunt:")
    print("  python -m bloodhound_band.run --agent scout")
    print("  python -m bloodhound_band.run --agent triage")
    print("  python -m bloodhound_band.run --agent verify")
    print("  python -m bloodhound_band.run --kickoff --area checkout")


if __name__ == "__main__":
    main()
