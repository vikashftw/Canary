"""Run the Bloodhound x Band swarm.

Offline (no Band account needed) — the in-process LocalBus simulator runs the full
hunt -> finding -> resolution -> verdict cascade and prints the room transcript:

    python -m bloodhound_band.run                 # or --offline

Live on Band (after `python -m bloodhound_band.setup_agents`):

    python -m bloodhound_band.run --agent scout    # run each agent (own shell/container)
    python -m bloodhound_band.run --agent triage
    python -m bloodhound_band.run --agent verify
    python -m bloodhound_band.run --kickoff --area checkout   # human opens a room + hunts
"""

from __future__ import annotations

import argparse
import asyncio
import logging

from bloodhound_band import config, contracts
from bloodhound_band.adapters import DetectionAdapter, TriageAdapter, VerifyAdapter
from bloodhound_band.orchestrator import LocalBus, render_transcript

logger = logging.getLogger(__name__)

_ADAPTERS = {"scout": DetectionAdapter, "triage": TriageAdapter, "verify": VerifyAdapter}


async def run_offline(area: str) -> int:
    bus = LocalBus()
    await bus.run_hunt(area)
    print(render_transcript(bus.transcript))
    verdict = bus.final_verdict()
    if verdict is None:
        print("\nFINAL: no verdict produced")
        return 1
    state = "VERIFIED ✓" if verdict["verified"] else "needs-human ✗"
    print(f"\nFINAL: finding {verdict['findingId']} -> {state}")
    return 0 if verdict["verified"] else 1


async def run_agent(role_key: str) -> int:
    creds = config.load_agent_creds()
    if role_key not in creds:
        raise SystemExit(
            f"no Band creds for '{role_key}' — run `python -m bloodhound_band.setup_agents` first."
        )
    agent_id, api_key = creds[role_key]
    adapter = _ADAPTERS[role_key]()

    from band import Agent

    agent = Agent.create(
        adapter=adapter,
        agent_id=agent_id,
        api_key=api_key,
        ws_url=config.ws_url(),
        rest_url=config.rest_url(),
    )
    logger.warning("running %s on Band — Ctrl-C to stop", config.ROLES[role_key].name)
    await agent.run()
    return 0


async def run_kickoff(area: str) -> int:
    api_key = config.band_api_key()
    if not api_key:
        raise SystemExit("BAND_API_KEY is required to kick off a live Band room.")
    creds = config.load_agent_creds()
    missing = [r.key for r in config.ROLE_ORDER if r.key not in creds]
    if missing:
        raise SystemExit(f"missing agent creds for {missing} — run setup_agents first.")

    from thenvoi_rest import AsyncRestClient, ChatMessageRequest, ParticipantRequest
    from thenvoi_rest.human_api_chats import CreateMyChatRoomRequestChat
    from thenvoi_rest.types import ChatMessageRequestMentionsItem as Mention

    human = AsyncRestClient(api_key=api_key, base_url=config.rest_url())
    scout_id, scout_key = creds["scout"]
    scout_identity = await AsyncRestClient(
        api_key=scout_key, base_url=config.rest_url()
    ).agent_api_identity.get_agent_me()
    scout_name = scout_identity.data.name

    room = await human.human_api_chats.create_my_chat_room(chat=CreateMyChatRoomRequestChat())
    room_id = room.data.id
    for _key, (agent_id, _k) in creds.items():
        await human.human_api_participants.add_my_chat_participant(
            room_id, participant=ParticipantRequest(participant_id=agent_id)
        )

    content = f"{contracts.hunt_message(area)}\n@{scout_name} — go."
    await human.human_api_messages.send_my_chat_message(
        room_id,
        message=ChatMessageRequest(
            content=content, mentions=[Mention(id=scout_id, name=scout_name)]
        ),
    )
    print(
        f"\nHunt sent to room {room_id} (@{scout_name}). "
        "Watch the three agents collaborate on Band."
    )
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="bloodhound-band", description="Bloodhound x Band swarm")
    p.add_argument("--offline", action="store_true", help="run the in-process simulator (no Band)")
    p.add_argument("--agent", choices=list(_ADAPTERS), help="run one agent live on Band")
    p.add_argument("--kickoff", action="store_true", help="open a Band room + send the hunt")
    p.add_argument("--doctor", action="store_true", help="preflight: offline + live readiness")
    p.add_argument("--area", default="checkout", help="surface to hunt (default: checkout)")
    p.add_argument("-v", "--verbose", action="store_true")
    args = p.parse_args(argv)
    logging.basicConfig(
        level=logging.INFO if args.verbose else logging.WARNING,
        format="%(levelname)s %(name)s: %(message)s",
    )

    if args.doctor:
        from bloodhound_band import doctor

        return doctor.main()
    if args.agent:
        return asyncio.run(run_agent(args.agent))
    if args.kickoff:
        return asyncio.run(run_kickoff(args.area))
    return asyncio.run(run_offline(args.area))


if __name__ == "__main__":
    raise SystemExit(main())
