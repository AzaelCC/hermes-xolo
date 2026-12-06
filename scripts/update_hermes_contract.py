#!/usr/bin/env python3
"""Copy Hermes' gateway contract into spec/hermes/ and record where it came from.

Usage: python scripts/update_hermes_contract.py <path to a hermes-agent checkout>

The checkout must be a clean git tree at the commit you want to pin (check out a tag or a
reviewed commit first). The script refuses a contract file with local modifications, so the
pinned commit always describes the bytes in this repo.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

CONTRACT = "apps/shared/src/gateway-contract.openrpc.json"
ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "spec" / "hermes"


def git(checkout: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(checkout), *args], check=True, capture_output=True, text=True
    ).stdout.strip()


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    checkout = Path(argv[0]).resolve()
    source = checkout / CONTRACT
    if not source.is_file():
        print(f"no contract at {source}", file=sys.stderr)
        return 1
    if git(checkout, "status", "--porcelain", "--", CONTRACT):
        print(f"{CONTRACT} has local changes in {checkout}; pin a clean commit", file=sys.stderr)
        return 1

    head = git(checkout, "rev-parse", "HEAD")
    contract_commit, contract_date = git(checkout, "log", "-1", "--format=%H %cI", "--", CONTRACT).split(" ", 1)

    shutil.copyfile(source, DEST / "gateway-contract.openrpc.json")
    (DEST / "contract.properties").write_text(
        "# Where spec/hermes/gateway-contract.openrpc.json came from. Written by scripts/update_hermes_contract.py.\n"
        "# The Android build reads this file and stamps the commit into the generated code (GatewayContractInfo).\n"
        "source=https://github.com/NousResearch/hermes-agent\n"
        f"path={CONTRACT}\n"
        "# hermes-agent HEAD the copy was taken from\n"
        f"commit={head}\n"
        "# the last hermes-agent commit that changed the contract file itself\n"
        f"contract_commit={contract_commit}\n"
        f"contract_date={contract_date}\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"pinned hermes-agent {head[:12]} (contract last changed in {contract_commit[:12]}, {contract_date})")
    print("now run: cd android && ./gradlew :protocol:check")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
