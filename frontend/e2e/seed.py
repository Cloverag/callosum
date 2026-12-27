"""What the browser test starts from: a board member to own work, a meeting being held, and two names read from a memo.

Runs in CI after `callosum init`, on a database that is thrown away. Never run it on yours.
"""

import json
import uuid

import psycopg

from callosum import store
from callosum.config import settings

WS = store.DEFAULT_WORKSPACE_ID
doc, chunk, text = str(uuid.uuid4()), str(uuid.uuid4()), "Ana Ito leads Project Harbor."

with psycopg.connect(settings().postgres_dsn) as conn, store.neo(wait=5) as driver:
    # The development sign-in is the first person in the workspace; `init` creates all three at once.
    conn.execute("UPDATE principal SET created_at = created_at - interval '1 day' WHERE role = 'founder'")
    conn.execute("INSERT INTO board_member (workspace_id, full_name, role) VALUES (%s, 'Ana Ito', 'director')", (WS,))
    conn.execute(
        "INSERT INTO meeting (id, workspace_id, title, status, scheduled_start, scheduled_end) VALUES"
        " ('00000000-0000-4000-8000-000000000001', %s, 'Harbor board', 'in_progress', now() - interval '1 hour', now() + interval '1 hour')",
        (WS,),
    )
    conn.execute(
        "INSERT INTO document (id, workspace_id, title, doc_type, raw_text, content_hash, sensitivity)"
        " VALUES (%s, %s, 'Harbor memo', 'memo', %s, 'e2e', 1)", (doc, WS, text),
    )
    conn.execute(
        "INSERT INTO chunk (id, workspace_id, document_id, ordinal, text, start_char, end_char, sensitivity)"
        " VALUES (%s, %s, %s, 0, %s, 0, %s, 1)", (chunk, WS, doc, text, len(text)),
    )
    store.upsert_chunk_node(driver, chunk_id=chunk, document_id=doc, ordinal=0, sensitivity=1, workspace_id=WS)
    for name, kind in (("Ana Ito", "Person"), ("Project Harbor", "Topic")):
        conn.execute(
            "INSERT INTO proposed_change (workspace_id, document_id, chunk_id, kind, payload)"
            " VALUES (%s, %s, %s, 'add_entity', %s)",
            (WS, doc, chunk, json.dumps({"name": name, "type": kind, "chunk_id": chunk})),
        )
