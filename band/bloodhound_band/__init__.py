"""Bloodhound × Band.ai — the dual-oracle swarm collaborating over Band.

Bloodhound's three oracles become three Band agents that hand work to each other
in a shared Band room, passing the FROZEN `Finding` / `Resolution` contracts:

    Bloodhound-Scout  (detect)  --Finding-->  Bloodhound-Triage  (triage/fix)
                                              --Resolution-->  Bloodhound-Verify

Each agent is a deterministic `SimpleAdapter` (no LLM in the loop) that shells out
to Bloodhound's existing CLI-clean seams (`src/cli.ts`, `explorer/verify.ts`,
the explorer) — exactly the "a Band.ai adapter invokes triage" pattern the engine
CLI was designed for. That satisfies the Band prize requirement (>=2 agents
collaborating via Band) by reusing the spine, not rebuilding it.

Live vs offline mirrors the rest of Bloodhound: with `BAND_API_KEY` + provisioned
agents the agents run on the real Band platform; otherwise the in-process
`LocalBus` simulator runs the SAME adapter logic offline (and in tests).
"""

from __future__ import annotations

__all__ = ["__version__"]

__version__ = "0.1.0"
