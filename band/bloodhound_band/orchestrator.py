"""LocalBus — an in-process simulator of the Band room, for offline runs + tests.

It wires the three adapters together and delivers messages between them exactly
as Band would, running the SAME `on_message` logic that runs live. No BAND_API_KEY,
no network. This is the offline demo (`run.py --offline`) and the e2e test harness.

Each agent gets a `_BusTools` (a `FakeAgentTools` whose `send_message` also routes
onto the bus queue). The driver drains the queue, delivering every message to all
other agents; marker-based routing means non-recipients no-op, so the cascade is
hunt -> finding -> resolution -> verdict and then terminates.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone

from band.core.types import PlatformMessage
from band.testing.fake_tools import FakeAgentTools

from bloodhound_band import config, contracts
from bloodhound_band.adapters import DetectionAdapter, TriageAdapter, VerifyAdapter
from bloodhound_band.cli_bridge import CliBridge

logger = logging.getLogger(__name__)

_HUMAN = "human"


@dataclass
class Sent:
    """One message that crossed the room."""

    sender: str
    content: str
    mentions: list[str]


class _BusTools(FakeAgentTools):
    """FakeAgentTools that ALSO enqueues sent messages onto the local bus."""

    def __init__(self, sender_name: str, bus: "LocalBus") -> None:
        super().__init__(room_id=bus.room_id)
        self._sender_name = sender_name
        self._bus = bus

    async def send_message(self, content, mentions=None):  # type: ignore[override]
        out = await super().send_message(content, mentions)
        self._bus.enqueue(self._sender_name, content, [str(m) for m in (mentions or [])])
        return out


class LocalBus:
    """A three-agent Bloodhound room you can run without Band."""

    def __init__(
        self,
        bridge: CliBridge | None = None,
        *,
        room_id: str = "room-local",
        max_steps: int = 50,
    ) -> None:
        self.room_id = room_id
        self.max_steps = max_steps
        bridge = bridge or CliBridge()
        self.adapters = {
            config.SCOUT.name: DetectionAdapter(bridge),
            config.TRIAGE.name: TriageAdapter(bridge),
            config.VERIFY.name: VerifyAdapter(bridge),
        }
        self.tools = {name: _BusTools(name, self) for name in self.adapters}
        self._queue: list[Sent] = []
        self.transcript: list[Sent] = []

    def enqueue(self, sender: str, content: str, mentions: list[str]) -> None:
        self._queue.append(Sent(sender, content, mentions))

    async def run_hunt(self, area: str = "checkout") -> list[Sent]:
        """Kick off a hunt and drain the room until the cascade settles."""
        self.enqueue(_HUMAN, contracts.hunt_message(area), [config.SCOUT.name])
        steps = 0
        while self._queue and steps < self.max_steps:
            steps += 1
            sent = self._queue.pop(0)
            self.transcript.append(sent)
            for name, adapter in self.adapters.items():
                if name == sent.sender:
                    continue  # never deliver a message back to its sender
                await adapter.on_message(
                    self._platform_message(sent, name),
                    self.tools[name],
                    None,
                    None,
                    None,
                    is_session_bootstrap=False,
                    room_id=self.room_id,
                )
        if steps >= self.max_steps:
            logger.warning("LocalBus hit max_steps=%s — possible message loop", self.max_steps)
        return self.transcript

    def final_verdict(self) -> dict | None:
        for sent in reversed(self.transcript):
            verdict = contracts.parse_verdict(sent.content)
            if verdict is not None:
                return verdict
        return None

    def _platform_message(self, sent: Sent, recipient: str) -> PlatformMessage:
        return PlatformMessage(
            id=f"m{len(self.transcript)}",
            room_id=self.room_id,
            content=sent.content,
            sender_id=sent.sender,
            sender_type="user" if sent.sender == _HUMAN else "agent",
            sender_name=sent.sender,
            message_type="message",
            metadata={},
            created_at=datetime.now(timezone.utc),
        )


def render_transcript(transcript: list[Sent]) -> str:
    """A readable room log for the CLI/demo."""
    lines = ["", "=" * 64, "  BLOODHOUND × BAND — room transcript", "=" * 64]
    for sent in transcript:
        marker, _, _ = sent.content.partition("\n")
        to = f" → @{', @'.join(sent.mentions)}" if sent.mentions else ""
        lines.append(f"  {sent.sender}{to}")
        lines.append(f"    {marker}")
    lines.append("=" * 64)
    return "\n".join(lines)
