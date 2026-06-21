# Bloodhound × Band.ai

Bloodhound's dual-oracle QA swarm, collaborating over **[Band.ai](https://band.ai)**.

The three Bloodhound oracles become three Band agents that hand work to each other in
a shared Band room, passing the **frozen `Finding` / `Resolution` contracts**:

```
@Bloodhound-Scout ──Finding──▶ @Bloodhound-Triage ──Resolution──▶ @Bloodhound-Verify
    (detect)                      (triage + fix)                      (verify)
       ▲                                                                  │
       └─────────────────────────── verdict ◀────────────────────────────┘
```

Each agent is a deterministic `SimpleAdapter` (no LLM in the loop). It reacts to a room
message and shells out to Bloodhound's existing **CLI-clean seams** — exactly the
"a Band.ai adapter invokes triage" pattern the engine CLI was designed for:

| agent | does | shells out to |
|---|---|---|
| **Scout** | files a `Finding` on the cart-total invariant break | the Browserbase explorer (or the seed Finding) |
| **Triage** | dedup → Sentry trace → judge → fix → regression test → `Resolution` | `npx tsx src/cli.ts --stdin` |
| **Verify** | re-runs the regression test, reports verified | `npx tsx explorer/verify.ts` |

This satisfies the **Band prize** (≥2 agents collaborating via Band) by *reusing the
spine*, not rebuilding it.

## Run it offline (no Band account)

The in-process `LocalBus` simulator runs the SAME adapter logic with no credentials:

```bash
cd band
pip install -e .
python -m bloodhound_band.run        # prints the hunt → finding → resolution → verdict transcript
```

## Run it live on Band

```bash
export BAND_API_KEY=band_u_...                    # from https://platform.band.ai
python -m bloodhound_band.setup_agents            # registers the 3 agents → agent_config.yaml
python -m bloodhound_band.run --agent scout       # each agent in its own shell / container
python -m bloodhound_band.run --agent triage
python -m bloodhound_band.run --agent verify
python -m bloodhound_band.run --kickoff --area checkout   # human opens a room + sends the hunt
```

Live triage/verify use the real engine + Browserbase when their env is present
(`REDIS_URL`, `SENTRY_*`, `APP_URL`, `BROWSERBASE_API_KEY`, `BLOODHOUND_VERIFY`); otherwise
they degrade to the cached fix + the engine's `verified` flag — the same "live
best-effort, offline-safe" rule as the rest of Bloodhound.

## Tests

```bash
pip install -e ".[dev]"
pytest                      # offline: injects a fake CLI runner, no Node needed
ruff check . && ruff format --check .
```

## Design notes

- **Routing is by message marker** (`contracts.py`): an agent ignores any message that
  isn't its cue, so the room can broadcast freely and the cascade can't loop.
- **`FakeAgentTools`** (from `band.testing`) backs the offline tests; the real
  `AgentTools` backs the live path — both satisfy `AgentToolsProtocol`, so the tests
  exercise the real `on_message` logic, only the transport differs.
- Built against **band-sdk 1.0.0** (`band` + `thenvoi_rest`); `setup_agents.py` / `run.py`
  hold the exact platform calls (`register_my_agent`, `create_my_chat_room`,
  `add_my_chat_participant`, `send_my_chat_message`).
- Secrets (`BAND_API_KEY`, `agent_config.yaml`) are gitignored — never committed.
