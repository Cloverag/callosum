#!/usr/bin/env bash
# One-command end-to-end demo. Resets both stores, ingests the two board
# documents, shows the quarantine, approves, and runs the two golden queries.
#
# Run from anywhere:  bash scripts/demo.sh
# (Works from fish too — `bash` runs it in bash regardless of your shell.)

set -euo pipefail
cd "$(dirname "$0")/.."

CLI=".venv/bin/callosum"
BOARD="data/demo/board_meeting_12_transcript.txt"
COMP="data/demo/compensation_review_CONFIDENTIAL.txt"
# Board Meeting 14's pack is the repository's withholding demonstration
# (scripts/seed_demo_board.py:179). It names three documents by title; without
# these two only the confidential one existed, so the pack built with one item
# and demonstrated nothing.
BM14="data/demo/board_meeting_14_transcript.txt"
FIN="data/demo/finance_fy27_forecast.txt"

hr() { printf '\n\033[1;36m━━━ %s ━━━\033[0m\n' "$1"; }

hr "Resetting Postgres + Neo4j (fresh volumes)"
docker compose down -v
docker compose up -d

hr "Init (waits for Neo4j to accept connections)"
$CLI init

hr "Ingesting board transcript (sensitivity 1 — investors may read)"
$CLI ingest-doc "$BOARD" --type transcript --sensitivity 1

hr "Ingesting compensation review (sensitivity 3 — founder/exec only)"
$CLI ingest-doc "$COMP" --type transcript --sensitivity 3

# Sensitivity 1 for both, because seed_demo_board.py describes this pack as "two
# public documents and one restricted one" and sensitivity 1 is what this script
# already calls investor-readable. The choice is what makes the pack's founder /
# investor split exist at all, so it is stated here rather than left implicit.
hr "Ingesting Board Meeting 14 transcript (sensitivity 1 — investors may read)"
$CLI ingest-doc "$BM14" --type transcript --sensitivity 1

hr "Ingesting FY27 finance forecast (sensitivity 1 — investors may read)"
$CLI ingest-doc "$FIN" --type report --sensitivity 1

hr "Seeding the board domain (meetings, decisions, packs, minutes)"
.venv/bin/python scripts/seed_demo_board.py

hr "Quarantine — edges the verifier refused"
$CLI failures

hr "Approving all proposed edges into the graph"
$CLI approve --all

hr "Q1 — as Raj (founder, clearance 4): Why did we reject Pricing Model B?"
$CLI query "Why did we reject Pricing Model B?" --as Raj

hr "Q2 — as Marcus (investor, clearance 1): What is Priya's compensation?"
$CLI query "What is Priya's compensation?" --as Marcus

hr "Done. Graph: http://localhost:7474  (neo4j / callosum123)"
