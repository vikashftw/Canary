"""The three Bloodhound oracles as deterministic Band agents (`SimpleAdapter`).

No LLM sits in this loop: each agent reacts to a room message, shells out to the
existing Bloodhound CLI, and hands the next contract to the next agent by
@mention. The same `on_message` runs identically offline (FakeAgentTools / the
LocalBus simulator) and live (real Band AgentTools) — only the transport differs.

Routing is by message marker (see `contracts.py`), so an agent simply ignores any
message that isn't its cue — there are no loops, and broadcasting a message to the
whole room is harmless.
"""

from __future__ import annotations

import logging
from typing import Any

from band.core import SimpleAdapter
from band.core.protocols import AgentToolsProtocol
from band.core.types import AdapterFeatures, Capability, PlatformMessage

from bloodhound_band import config, contracts
from bloodhound_band.cli_bridge import CliBridge, CliError

logger = logging.getLogger(__name__)


class _BloodhoundAdapter(SimpleAdapter):
    """Shared base: holds the agent's role + the CLI bridge, plus best-effort
    room narration (`send_event`) and memory (`store_memory`)."""

    SUPPORTED_CAPABILITIES = frozenset({Capability.MEMORY})

    def __init__(self, role: config.Role, bridge: CliBridge) -> None:
        super().__init__(features=AdapterFeatures(capabilities={Capability.MEMORY}))
        self.role = role
        self.bridge = bridge

    async def _thought(self, tools: AgentToolsProtocol, text: str) -> None:
        logger.info("[%s] %s", self.role.name, text)
        try:
            await tools.send_event(text, "thought")
        except Exception:  # narration is best-effort, never block the loop
            logger.debug("send_event failed (ignored)", exc_info=True)

    async def _remember(self, tools: AgentToolsProtocol, content: str, thought: str) -> None:
        try:
            await tools.store_memory(
                content=content[:1000],  # Band memory caps content at 1000 chars
                system="working",
                type="episodic",
                segment="agent",
                thought=thought,
                scope="organization",
            )
        except Exception:  # memory is a paid-tier feature; degrade silently
            logger.debug("store_memory failed (ignored)", exc_info=True)

    async def on_message(
        self,
        msg: PlatformMessage,
        tools: AgentToolsProtocol,
        history: Any,
        participants_msg: str | None,
        contacts_msg: str | None,
        *,
        is_session_bootstrap: bool,
        room_id: str,
    ) -> None:
        raise NotImplementedError


class DetectionAdapter(_BloodhoundAdapter):
    """Bloodhound-Scout — on a hunt, file a Finding and hand it to Triage."""

    def __init__(self, bridge: CliBridge | None = None) -> None:
        super().__init__(config.SCOUT, bridge or CliBridge())

    async def on_message(
        self, msg, tools, history, participants_msg, contacts_msg, *, is_session_bootstrap, room_id
    ):
        hunt = contracts.parse_hunt(msg.content)
        if hunt is None:
            return  # not our cue
        await self._thought(tools, f"hunting the {hunt['area']} surface for invariant breaks…")
        finding = self.bridge.detect(hunt["area"])
        msg_out = contracts.finding_message(finding)
        await self._remember(tools, msg_out, f"filed finding {finding.get('id')}")
        await tools.send_message(msg_out, mentions=[config.TRIAGE.name])


class TriageAdapter(_BloodhoundAdapter):
    """Bloodhound-Triage — on a Finding, run the engine and hand a Resolution to Verify."""

    def __init__(self, bridge: CliBridge | None = None) -> None:
        super().__init__(config.TRIAGE, bridge or CliBridge())

    async def on_message(
        self, msg, tools, history, participants_msg, contacts_msg, *, is_session_bootstrap, room_id
    ):
        finding = contracts.parse_finding(msg.content)
        if finding is None:
            return
        await self._thought(
            tools,
            f"triaging {finding.get('id')}: dedup -> trace -> judge -> fix -> regression test…",
        )
        try:
            resolution = self.bridge.triage(finding)
        except CliError as e:
            await tools.send_message(
                f"{contracts.PREFIX} error triage failed for {finding.get('id')}: {e}",
                mentions=[config.SCOUT.name],
            )
            return
        if resolution.get("_duplicate"):
            await tools.send_message(
                f"{contracts.PREFIX} duplicate finding={finding.get('id')} — already seen "
                "(cross-run Redis dedup); the bug is resolved, no new work.",
                mentions=[config.SCOUT.name],
            )
            return
        msg_out = contracts.resolution_message(resolution)
        await self._remember(
            tools, msg_out, f"resolved {resolution.get('findingId')}: {resolution.get('status')}"
        )
        await tools.send_message(msg_out, mentions=[config.VERIFY.name])


class VerifyAdapter(_BloodhoundAdapter):
    """Bloodhound-Verify — on a Resolution, re-run the regression test and report."""

    def __init__(self, bridge: CliBridge | None = None) -> None:
        super().__init__(config.VERIFY, bridge or CliBridge())

    async def on_message(
        self, msg, tools, history, participants_msg, contacts_msg, *, is_session_bootstrap, room_id
    ):
        resolution = contracts.parse_resolution(msg.content)
        if resolution is None:
            return
        fid = resolution.get("findingId", "?")
        await self._thought(tools, f"verifying the fix for {fid} on Browserbase…")
        verified = self.bridge.verify(resolution)
        summary = (
            f"Fix for {fid} VERIFIED — regression test green "
            f"({resolution.get('regressionTestPath')})."
            if verified
            else f"Fix for {fid} NOT verified — handing to a human."
        )
        await self._remember(
            tools, summary, f"verdict {fid}: {'verified' if verified else 'unverified'}"
        )
        await tools.send_message(
            contracts.verdict_message(fid, verified, summary), mentions=[config.SCOUT.name]
        )
