"""Shell out to Bloodhound's CLI-clean seams from the Band agents.

This is the "a Band.ai adapter invokes triage" pattern the engine CLI was built
for (pure JSON in / JSON out). The Band agents stay thin: they pass contracts
through Band, and the real work runs in the existing TS CLIs:

  - detect : the seeded Finding fixture (offline/demo) or the Browserbase explorer
  - triage : `npx tsx src/cli.ts --stdin`  (Finding JSON in -> Resolution JSON out)
  - verify : `npx tsx explorer/verify.ts`   (exit 0 = the regression test passed)

The process `runner` is injectable so the adapters + orchestrator are unit-tested
with NO Node toolchain (tests pass a fake runner that returns canned output) —
mirroring the engine's own injectable `RunFn`.
"""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from bloodhound_band import config
from bloodhound_band.contracts import is_resolution


class CliError(RuntimeError):
    """A Bloodhound CLI exited non-zero or returned an unexpected payload."""


@dataclass(frozen=True)
class RunResult:
    returncode: int
    stdout: str
    stderr: str


# (cmd, input_text, env, cwd, timeout) -> RunResult
Runner = Callable[
    [list[str], "str | None", "dict[str, str] | None", "str | None", float], RunResult
]


def subprocess_runner(
    cmd: list[str],
    input_text: str | None = None,
    env: dict[str, str] | None = None,
    cwd: str | None = None,
    timeout: float = 240.0,
) -> RunResult:
    """Default runner: a thin `subprocess.run` wrapper that never raises on a
    non-zero exit (the caller decides) but does surface spawn/timeout failures as
    a non-zero RunResult."""
    try:
        proc = subprocess.run(
            cmd,
            input=input_text,
            capture_output=True,
            text=True,
            env=env,
            cwd=cwd,
            timeout=timeout,
        )
        return RunResult(proc.returncode, proc.stdout, proc.stderr)
    except subprocess.TimeoutExpired as e:
        return RunResult(124, e.stdout or "", f"timeout after {timeout}s")
    except (OSError, ValueError) as e:  # command not found, bad args, etc.
        return RunResult(127, "", f"spawn error: {e}")


class CliBridge:
    """Runs Bloodhound's CLIs on behalf of the Band agents."""

    def __init__(
        self,
        repo_root: Path | str = config.REPO_ROOT,
        runner: Runner = subprocess_runner,
        env: dict[str, str] | None = None,
    ) -> None:
        self.repo_root = Path(repo_root)
        self.runner = runner
        self.env = dict(env) if env is not None else os.environ.copy()

    # --- detect ---------------------------------------------------------------

    def detect(self, area: str = "checkout") -> dict:
        """Produce a Finding. Live explorer when enabled+reachable, else the seed."""
        if config.live_explore_enabled():
            live = self._live_explore(area)
            if live is not None:
                return live
        return self._seed_finding()

    def _seed_finding(self) -> dict:
        seed = self.repo_root / "fixtures" / "sample-finding.json"
        return json.loads(seed.read_text(encoding="utf-8"))

    def _live_explore(self, area: str) -> dict | None:
        """Best-effort: run the Browserbase explorer, read its newest Finding.

        Returns None on any failure so detection always degrades to the seed.
        """
        res = self.runner(
            ["npm", "run", "--silent", "explore"],
            None,
            self.env,
            str(self.repo_root / "explorer"),
            240.0,
        )
        if res.returncode != 0:
            return None
        findings_dir = self.repo_root / "explorer" / "findings"
        try:
            newest = max(findings_dir.glob("find_*.json"), key=lambda p: p.stat().st_mtime)
            return json.loads(newest.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            return None

    # --- triage ---------------------------------------------------------------

    def triage(self, finding: dict) -> dict:
        """Run the engine CLI on a Finding -> Resolution dict.

        A `duplicate` verdict from cross-run dedup is returned with a
        `_duplicate` marker so the agent can report it without crashing.
        """
        res = self.runner(
            ["npx", "tsx", "src/cli.ts", "--stdin"],
            json.dumps(finding),
            self.env,
            str(self.repo_root),
            240.0,
        )
        if res.returncode != 0:
            raise CliError(f"triage CLI exited {res.returncode}: {res.stderr.strip()[:400]}")
        try:
            data = json.loads(res.stdout)
        except (ValueError, TypeError) as e:
            raise CliError(f"triage CLI returned non-JSON: {e}") from e
        if isinstance(data, dict) and data.get("kind") == "duplicate":
            return {"_duplicate": True, **data}
        if not is_resolution(data):
            raise CliError("triage CLI did not return a valid Resolution")
        return data

    # --- verify ---------------------------------------------------------------

    def verify(self, resolution: dict) -> bool:
        """True iff the fix is verified.

        With an app URL configured (APP_URL/BASE_URL) the Browserbase verify
        oracle re-runs the regression test (exit 0 = pass). Offline, we trust the
        engine's own `verified` flag (it already ran the cached/CommandVerifier
        path when BLOODHOUND_VERIFY was set).
        """
        app_url = self.env.get("APP_URL") or self.env.get("BASE_URL")
        if app_url:
            res = self.runner(
                ["npx", "tsx", "explorer/verify.ts", resolution.get("regressionTestPath", "")],
                None,
                self.env,
                str(self.repo_root),
                240.0,
            )
            return res.returncode == 0
        return bool(resolution.get("verified"))
