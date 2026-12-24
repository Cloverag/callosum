#!/usr/bin/env bash
# Reproducible Phase 7 eval. Unlike demo.sh, the graph here is SEEDED, not extracted,
# so the result is identical every run — the whole point of run 6's finding: retrieval
# is measured against a fixed gold graph, extraction is measured separately.
#
#   Run from anywhere:  bash scripts/eval.sh
#
# Flow: reset → ingest (chunks + embeddings only, --no-extract) → seed gold graph →
#       run the stratified eval. No LLM extraction, so no run-to-run graph variance.

set -euo pipefail
cd "$(dirname "$0")/.."

CLI=".venv/bin/callosum"
BOARD="data/demo/board_meeting_12_transcript.txt"
BOARD13="data/demo/board_meeting_13_transcript.txt"
BOARD14="data/demo/board_meeting_14_transcript.txt"
BOARD15="data/demo/board_meeting_15_transcript.txt"
BOARD16="data/demo/board_meeting_16_transcript.txt"
FINANCE="data/demo/finance_fy27_forecast.txt"
SALES="data/demo/sales_fy27_forecast.txt"
COMP="data/demo/compensation_review_CONFIDENTIAL.txt"

hr() { printf '\n\033[1;36m━━━ %s ━━━\033[0m\n' "$1"; }

hr "Resetting Postgres + Neo4j (fresh volumes)"
docker compose down -v
docker compose up -d

hr "Migrations — the schema Alembic owns"
# Without this the script cannot run on a fresh volume at all, and has not been
# able to since 2026-07-18. `docker compose down -v` drops the database, Postgres
# re-initialises it from `schema/postgres.sql`, and that file has never contained
# the `membership` table — it moved to Alembic 0001 on 2026-07-18 and the initdb
# script was not updated (#183, filed against demo.sh; this script has the same
# defect). `callosum init` then dies on:
#
#     UndefinedTable: relation "membership" does not exist
#
# The last recorded run in eval/results-v2.csv is 2026-07-20, two days after the
# table moved. The published eval numbers are frozen at that date because this is
# where every clean run since has stopped.
#
# Waiting on pg_isready rather than assuming: `docker compose up -d` returns as
# soon as the container starts, not when Postgres accepts connections.
for i in $(seq 1 60); do
    docker compose exec -T postgres pg_isready -U callosum -d callosum >/dev/null 2>&1 && break
    [ "$i" -eq 60 ] && { echo "FATAL: postgres not ready in 60s"; exit 1; }
    sleep 1
done
.venv/bin/alembic upgrade head

hr "Init (waits for Neo4j)"
$CLI init

hr "Ingesting docs — chunks + embeddings only (--no-extract)"
$CLI ingest-doc "$BOARD" --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc "$BOARD13" --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc "$BOARD14" --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc "$FINANCE" --type memo --sensitivity 1 --no-extract
$CLI ingest-doc "$SALES" --type memo --sensitivity 1 --no-extract
$CLI ingest-doc "$BOARD15" --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc "$BOARD16" --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_operations_notes.txt --type notes --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_customer_email.md --type email --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_customer_call.vtt --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_operational_risk_memo.docx --type memo --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_board_appendix.pdf --type appendix --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_board_followup_email.md --type email --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_audit_followup_email.md --type email --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_restricted_email.md --type email --sensitivity 3 --no-extract
$CLI ingest-doc data/demo/messy_board_meeting_17_transcript.txt --type transcript --sensitivity 1 --no-extract
$CLI ingest-doc data/demo/messy_vendor_followup_email.md --type email --sensitivity 1 --no-extract
$CLI ingest-doc "$COMP" --type transcript --sensitivity 3 --no-extract
# The only sensitivity-4 document in the corpus, and the only thing that
# distinguishes founder (clearance 4) from exec (clearance 3): every other
# document is 1 or 3, so without this Raj and Priya see identical material.
$CLI ingest-doc data/demo/board_governance_note_FOUNDER_ONLY.txt --type memo --sensitivity 4 --no-extract

hr "Seeding the gold graph (deterministic — no LLM)"
$CLI seed-eval

hr "Running the stratified eval (hybrid vs vector-only)"
$CLI eval

hr "Done. Table above; full breakdown in eval/results.md"
