# Architecture Decision Records (ADRs)

Short records of *why* major structural choices were made, so the reasoning survives
past the session that made it. Format per record: Decision · Alternatives · Why · Status.
Status is **Accepted** (implemented + in `master`) or **Proposed** (design-only, not built).

There are **18 numbered ADRs**, 001 through 018, with no gaps. Product schema after the
frozen `schema/postgres.sql` base is Alembic; the linear chain currently heads at
**`0030_document_principal_role`**. ADR-007's original `0001→0005` wording is the
decision at the time, not the live head.

---

## ADR-001 — Two stores bridged by a shared chunk UUID
**Decision:** Postgres (records, vectors, RBAC, versions) + Neo4j (entity graph), joined by
a chunk UUID that Postgres mints and Neo4j reuses as a `(:Chunk)` node id.
**Alternatives:** single Postgres with `pgvector` + recursive CTEs for graph; single graph DB.
**Why:** vector recall and bounded multi-hop reasoning are different access patterns; one
UUID lets a vector hit walk into the graph and a graph hit fetch exact source text. Neither
store does both well alone — this bridge *is* the thesis.
**Status:** Accepted.

## ADR-002 — Tenant isolation via database RLS, not application-only filtering (Postgres)
**Decision:** Postgres Row-Level Security (`ENABLE`+`FORCE`) with a `tenant_isolation` policy
keyed on a session GUC (`app.workspace_id`).
**Alternatives:** add `WHERE workspace_id = ?` in every query (application-only).
**Why:** application-only filtering is one forgotten `WHERE` from a cross-tenant leak. RLS
makes isolation the database's job — fail-closed by default, enforced even for queries that
forget to filter.
**Status:** Accepted.

## ADR-003 — A non-superuser runtime role + two-DSN split
**Decision:** app connects as `callosum_app` (`NOSUPERUSER NOBYPASSRLS`, `postgres_app_dsn`);
migrations/admin use the `callosum` superuser (`postgres_dsn`).
**Alternatives:** run everything as the superuser created by `POSTGRES_USER`.
**Why:** **superusers bypass RLS unconditionally — `FORCE` cannot stop them.** RLS was silently
a no-op until the app stopped connecting as a superuser. This was the single most important
correctness fix in P1.
**Status:** Accepted.

## ADR-004 — Neo4j tenant isolation via entity-identity partitioning + query predicates
**Decision:** `workspace_id` is part of entity identity (`MERGE (e:Entity {name,type,workspace_id})`)
plus a workspace predicate on every graph read (seed gate, `readable_edges` path gate,
`entity_names_for_chunks`).
**Alternatives:** rely only on per-query `WHERE` predicates; per-workspace Neo4j databases
(Enterprise edition).
**Why:** Neo4j Community has no RLS, so isolation is query-level and fragile. A shared entity
node (same name across tenants) can't be fixed by a `WHERE` — the *node* is the leak. Baking
`workspace_id` into identity physically partitions the graph, so a colliding name can never
bridge two tenants; the query predicates are defence-in-depth on top.
**Status:** Accepted.

## ADR-005 — Deterministic frozen evaluation as the acceptance gate
**Decision:** the retrieval eval runs against a **seeded gold graph** (no LLM); the gated
metrics are **candidate recall** and **traversal-given-grounding**. LLM grounding metrics are
recorded but do not gate.
**Alternatives:** end-to-end answer-correctness as the gate.
**Why:** the hosted planner LLM is nondeterministic even at temp 0 (429s, sampling), so answer
text can't be a stable gate. Retrieval metrics are deterministic and are exactly what a schema
change (e.g. RLS) could regress — so they're the honest security/quality gate.
**Status:** Accepted. (A cleaner *split* — deterministic security eval fully separated from the
LLM eval — is Proposed in ADR-008-adjacent work / issue #10.)

## ADR-006 — Verified provenance; the research core is frozen
**Decision:** no graph edge exists without its verbatim evidence quote found in the source;
every write is provenance-stamped; the research engine (`store.py`/`retrieve.py` extraction,
verifier, planner, RBAC) is frozen behind `eval-baseline-v3`.
**Alternatives:** trust extractor output; allow ongoing edits to the core.
**Why:** the contribution is *verified* KG construction, not GraphRAG. Freezing prevents
silent regressions; the only sanctioned exception (tenancy) must reproduce `eval-baseline-v3`
exactly — predicates can only remove rows, so single-tenant behaviour is provably unchanged.
**Status:** Accepted.

## ADR-007 — Alembic for product-domain schema migrations
**Decision:** introduce Alembic (`meridian/migrations/`, single linear chain `0001→0005`) for
all post-freeze schema change; the frozen `schema/postgres.sql` remains the base schema.
**Alternatives:** keep hand-run raw SQL scripts.
**Why:** tenancy needed reversible, ordered, reviewable schema change across many tables; raw
scripts have no ordering or rollback. Alembic keeps one source of truth per table.
**Status:** Accepted.

## ADR-008 — Postgres as single source of truth, Neo4j a rebuildable projection
**Decision (proposed):** make Postgres canonical; `store.approve()` writes Postgres-first, then
projects to Neo4j; add a `rebuild-graph` command that replays approved changes → Neo4j.
**Alternatives:** current dual-write; full CQRS / event-sourcing with a message bus.
**Why:** the graph is already derived from approved `proposed_change` rows and `seed-eval`
already rebuilds deterministically, so this mostly *formalizes* an existing property and makes
graph inconsistency self-healing — **without** a message queue (which would add failure modes
for little V1 gain).
**Status:** Proposed — design-only, tracked in issue #10. Not built. Do not implement
without a freeze exception; `store.approve()` still dual-writes Neo4j-first then marks
Postgres approved.

## ADR-009 — Authentication is OIDC; the session is an httpOnly signed cookie
**Decision:** authenticate via an external OIDC provider. The result is a server-side
session carried in an **httpOnly, `SameSite=Lax`, signed cookie** — not a bearer token.
**Alternatives:** local password auth (credentials table, hashing, reset flow); magic-link
email; bearer token in `Authorization`.
**Why:** `principal` has no credential column and never has — there is nothing to
authenticate against, so *some* identity system had to be built. OIDC holds no secrets in
this repo, which removes password storage, reset flows and breach surface in one move.
The cookie follows from the deployment shape: the frontend is same-origin Next.js, so a
cookie is simpler *and* keeps the session out of JavaScript's reach. A bearer token earns
its keep only with a non-browser client, and none exists — adding one now would be paying
for a consumer we do not have.
**Status:** Accepted (P3, owner-approved 2026-07-29). Built — Keycloak OIDC and the
httpOnly session cookie are what the public demo uses.

## ADR-010 — OIDC subject → principal via a separate `principal_identity` table
**Decision:** a new table keying `(provider, subject)` UNIQUE → `principal_id`. **Not** a
column on `principal`, and **not** matched on email.
**Alternatives:** an `oidc_subject` column on `principal`; matching the OIDC `email` claim
against `principal.email` (which is already UNIQUE).
**Why:** email is the tempting option and the wrong one — it is mutable, it gets reassigned
between people when someone leaves, and providers do not guarantee it. OIDC identifies by
`(issuer, subject)`, which is stable and opaque, and that is what should be stored. A
separate table earns its place three ways: more than one provider becomes possible, an
identity can be revoked without touching the person record, and `principal` — declared in
the frozen `schema/postgres.sql` — is not reshaped. It is deliberately **not** tenant-scoped
and needs no RLS: identity is global, `membership` is what scopes. It must not be listable
by the runtime role beyond what login requires, because a table mapping people to external
identities is a directory leak if it can be enumerated.
**Status:** Accepted (P3, owner-approved 2026-07-29). Built — `principal_identity` via
`0017_principal_identity` / later identity migrations.

## ADR-011 — An unknown OIDC subject is rejected, never auto-provisioned
**Decision:** a successfully-authenticated subject with no `principal_identity` row is
**refused**. No `principal` is created as a side effect of login.
**Alternatives:** auto-provision a principal with no membership (authenticates, sees
nothing); auto-provision with a default membership.
**Why:** auto-provisioning creates identity records as a side effect of a stranger visiting
a URL, which turns an authentication endpoint into a write endpoint for anyone the provider
will authenticate — and with a public IdP that is potentially anyone. The middle option is
worse than it looks: it accumulates ghost principals that appear in no directory but exist
in the table, and `principal_identity` rows for people who were never invited. Membership is
what grants clearance in this system; an identity with no membership is not a lesser user,
it is a record nobody asked for. Provisioning is an administrative act and stays one.
**Status:** Accepted (P3, owner-approved 2026-07-29). Built — unknown subjects are
refused; the demo IdP user `stranger` exists specifically to prove that. **Amended by
ADR-021:** an invitation may create a person. A login alone still never does.

## ADR-012 — Workspace is selected explicitly and re-validated on every request
**Decision:** where a principal holds more than one membership, an explicit selection step
writes the chosen workspace into the session. Every subsequent request re-validates it
against `membership` before use.
**Alternatives:** infer a default (first, most recent, or only membership); accept the
workspace as a request parameter.
**Why:** storing the choice without re-checking it makes the session a cache of an
authorization fact, and a revoked membership would keep working until the session expired —
which is precisely when it must stop. Re-validating per request costs one indexed lookup and
means access ends when the membership does. Inferring a default is a smaller wrong: a
founder who belongs to two boards should never be *guessed* into one of them. Accepting it
from the request is ADR-013's whole subject.
**Status:** Accepted (P3, owner-approved 2026-07-29). Built — session workspace is
re-checked against an active membership on every request.

## ADR-013 — `workspace_id` and `clearance` are session-derived, enforced by a schema test
**Decision:** neither value may appear as an endpoint input — no path segment, query
parameter, body field or header. Both are derived server-side from the authenticated
session. **Enforced by an automated test that walks the OpenAPI schema and fails if any
endpoint declares either as a request input.**
**Alternatives:** a documented convention plus code review.
**Why:** every domain function takes `workspace_id` and passes it to `store.pg()`, which
sets the `app.workspace_id` GUC that **every RLS policy reads**. The moment a request can
influence that value, RLS is advisory for anyone who can send one —
`GET /api/resolutions?workspace_id=<someone-else's>` would be honoured, because the database
was told to trust the GUC. This is the limitation P2's acceptance record carries forward,
and P3 is where it stops being theoretical.

Convention is the wrong enforcement mechanism for a rule whose violation is invisible in
review: an endpoint that accepts `workspace_id` looks *ordinary*. The schema test makes the
rule mechanical — the same reasoning that made composite `(id, workspace_id)` foreign keys a
standing rule after p1.0.5, and the reason `meridian/tenancy.py` raises rather than
defaulting. Three layers now hold the same line: the guard rejects a missing workspace, the
session is the only source of a present one, and the test proves no endpoint offers a third.
**Status:** Accepted (P3, owner-approved 2026-07-29). Built — OpenAPI walk is
`tests/test_openapi_input_guard.py`.

## ADR-014 — API endpoints mirror the domain functions 1:1 for P3
**Decision:** each public function in `meridian/*.py` gets one endpoint, shaped as the
function is — `list_resolutions` → `GET /api/resolutions`, `get_resolution` →
`GET /api/resolutions/{id}`, `transition_resolution` →
`POST /api/resolutions/{id}/transition`. **Minus two arguments**: `workspace_id` and
`clearance` are never accepted from the client and are supplied by
`deps.current_principal` from the session (ADR-013). Pure helpers that touch no
database — `resolutions.tally`, `commitments.is_overdue` — get no endpoint at all;
they are computed client-side from data already returned.
**Alternatives:** task-shaped / BFF endpoints composed around screens
(`GET /api/meeting/{id}/prep-pack` returning meeting, agenda, pack and decisions in
one call).
**Why:** the frontend's `lib/*.ts` modules were deliberately written to mirror the
Python dataclasses field-for-field, so a 1:1 API makes each swap a change of transport
and nothing else — six of them become mechanical, and the existing frontend tests
become the acceptance criteria without being rewritten. It is also the reviewable
option: a reviewer can check an endpoint against one function rather than against a
composition whose behaviour lives in the endpoint itself.

**The cost, stated rather than discovered later:** 1:1 leaks the domain model into the
wire format, so a domain refactor becomes a breaking API change, and a screen needing
four aggregates makes four round trips. Both are real. Neither bites at P3's scale —
one frontend, same origin, no external consumers — and paying for a BFF layer before
any real flow exists would be designing against imagined screens.
**Revisit at P6**, when live meeting flows exist and the round-trip cost is measurable
rather than assumed. That is the point at which composition should be evidence-driven,
in keeping with the standing rule that structure follows measurement.
**Status:** Accepted (P3, owner-approved 2026-07-29). Not yet built — CP-B onward.

## ADR-015 — Minutes are workspace-scoped by design (Option 1)
**Decision:** `minutes` records are scoped by `workspace_id` (Postgres RLS) and carry no `sensitivity` column or `clearance` parameter.
**Alternatives:** Add coarse `sensitivity` level to `minutes`; derive clearance from meeting or board pack items.
**Why:** Minutes document formal board conclusions in high-level prose. A single `sensitivity` level for an entire minutes body would create a coarse classification trap — hiding routine resolutions (e.g. approving bank signatories) from an investor-clearance reader just because one paragraph mentions a sensitive topic. Sensitive raw source materials remain strictly clearance-filtered in `board_pack_item`.
**Status:** Accepted (Option 1, resolved in issue #49).


## ADR-016 — The dedup existence oracle is accepted, and made detectable
**Decision:** `intake_document`'s deduplication pre-check stays clearance-blind. A caller
who submits content already filed in their workspace receives `409` whether or not they
could have read the existing document. The oracle is **accepted** rather than closed, and
**every** duplicate refusal — hidden or not — is recorded as an
`intake_duplicate_refused` audit event.

**The leak, stated plainly.** Dedup is content-addressed and per-workspace
(`uq_document_workspace_content_hash`, migration `0022`). Submitting bytes therefore
answers the question "does this workspace already hold this?" for any caller at any
clearance. P4's exit criterion names *hints*, and this is one: a clearance-1 observer who
obtains a leaked memo can paste it into intake and have the board's possession of it
confirmed — corroborating the leak without reading anything they did not already have.

**Alternatives, and why each was rejected:**

- **Add `AND sensitivity <= %s` to the pre-check.** Does not work. The pre-check then
  passes, the INSERT hits the unique index, and the `UniqueViolation` handler raises the
  same `DuplicateDocumentError` one step later. The oracle is a property of
  content-addressed dedup, not of where the predicate sits.
- **Answer as if the intake succeeded.** Closes the oracle by lying. Returning `201` for a
  document that was not filed reports an event that did not happen, which `rules.md` §2
  forbids, and any client trusting the `201` is corrupted. Returning the *existing*
  document's id would disclose more than the `409` did.
- **File a second row at the caller's level.** Requires dropping the per-workspace hash
  uniqueness `0022` just established, and it is **incoherent with the id scheme**: chunk
  and document ids derive from `uuid5(namespace, workspace:content_hash[:ordinal])`, so
  two rows with the same content in the same workspace produce *identical* ids and would
  `MERGE` onto the same Neo4j bridge nodes. Verified, not assumed. Making this option work
  means redesigning the derivation that gives intake its replay-safety.
- **Accept silently.** Defensible on impact — the caller must already possess the exact
  bytes — but it leaves a known disclosure undocumented, which is the state this ADR
  exists to end.

**Why accept-and-detect.** The disclosure is real but bounded: it is confirmation, not
content, and it requires the caller to hold the exact bytes already. Every way of removing
it costs more than it saves — a lie on the wire, or a schema redesign that breaks
replay-safety. What was missing was not a fix but a decision, and a way to notice the
oracle being used. This product already has an append-only audit trail; "detectable rather
than prevented" is a posture it can actually support.

**Every refusal is audited, not only the hidden ones.** If a row appeared only when the
collision was above the actor's clearance, the *presence* of the row would be the
disclosure, and the audit trail would become a second copy of the oracle for whoever can
read it. The payload carries `actor_could_read` instead. The race path — where the unique
index rather than the pre-check produces the `409` — is audited too, because the caller
learns the identical fact there.

**Depends on D7.** `aggregate_id` is the existing document's id: the correct aggregate, and
also the identifier the oracle would disclose. There is no audit read endpoint today. If
one is built, it must be clearance-aware, or it hands back exactly what the refusal
withheld.

**Cost, stated rather than discovered later.** Intake now writes on a refusal path, so a
duplicate submission costs one extra round trip and a row. A workspace whose users
frequently resubmit will accumulate audit rows that record no state change.

**Status:** Accepted (P4, resolved in issue #147 finding 1). Revisit if an audit read
endpoint is specified (D7), or if intake ever accepts content the submitter does not
already hold — a URL fetch or an integration pull would remove the "already has the bytes"
bound this decision rests on.
> **ADR-016's reservation is closed.** This note said the number was claimed by the then-open
> PR #153 and deliberately left as a gap. #153 merged, ADR-016 is the record directly above,
> and there is no gap. Kept rather than deleted because the reservation is why the numbers
> arrived out of order — 017 and 018 were written while 016 was still a hole — and that is
> worth one sentence to a reader who notices.

## ADR-017 — A document is corrected by supersession, and a revision may never lower sensitivity
**Decision:** `document` gains `superseded_by_id` and `revision` (`0024_document_version`). A correction is a **new document** linked to the one it replaces; the predecessor's text, chunks and extracted graph facts are never edited. `supersede_document` refuses a revision below its predecessor's sensitivity, refuses a second successor, and answers 404 — not 403 — for a predecessor above the caller's clearance. `superseded_by_id` is **nulled per caller** when the successor is above their clearance, and `version_chain` discloses withheld revisions as a **count** with `current_id: null` when the current revision is one of them.

**Alternatives:** (a) edit the document in place and bump a version counter; (b) allow any sensitivity on a revision and rely on review; (c) return the raw `superseded_by_id` and let the 404 on lookup protect it; (d) fall back to the newest *readable* revision as `current_id`; (e) filter the chain walk by clearance in SQL.

**Why:**
- **(a) is disqualified by §2.** A board that can rewrite its own record has no record, and the graph facts extracted from the old text would silently stop matching the document they cite. Every peer aggregate — `decision`, `board_pack`, `minutes` — already supersedes rather than mutates; `document` was the outlier, and it is the object the whole graph derives from.
- **(b) is the security core.** A corrected copy of a confidential document filed as public republishes its lineage one clearance rung down, and content-hash dedup cannot catch it because a correction is by definition different bytes. Raising sensitivity stays permitted: it withdraws access rather than granting it. The refusal is a refusal, never a clamp, for the reason recorded on `SensitivityAboveClearanceError` (#143).
- **(c) fails on a property specific to this system.** Document ids are not opaque: `_document_id` is `uuid5(_INTAKE_NAMESPACE, f"{workspace_id}:{content_hash}")` and the namespace is a fixed public constant in `meridian/documents.py`. A holder of candidate plaintext can derive the id and compare it, so returning one for an unreadable document is a **content-confirmation oracle**, not a dangling handle — the leaked-memo scenario from #147 without needing intake. Found by a test asserting against the raw response body, not by review.
- **(d) inverts the feature.** Marking the newest readable revision as current would badge a document the board has already corrected as the one in force, with no signal to the reader. `null` is worse news and a true statement.
- **(e) cannot count what it never selected**, and would break the walk at the first withheld link — reporting the fragment before it as the whole history, telling a reader a chain ends where their clearance does. The walk therefore reads the chain unfiltered and redacts on the way out.

**Consequences, stated rather than discovered later:**
- Because a revision may never *lower* sensitivity, chain sensitivities are monotonically non-decreasing, so readable revisions are always a **prefix** and withheld ones a **suffix** — visible revision numbers have no gaps and disclose no position. That is a consequence of the downgrade rule, not an assumption in the walk, and `test_readable_revisions_are_a_prefix_so_the_numbering_has_no_gaps` fails if the rule is relaxed, reopening the disclosure question deliberately.
- The redaction has **two implementations** — SQL (`_DOCUMENT_SELECT`) for list/get, in-memory for the chain walk, which needs the raw pointer to traverse on. A real cost, accepted because the alternative is a second read per revision; both are guarded by raw-body assertions so a divergence fails rather than drifts.
- There is **no `expected_version`**. `document` carries no version counter: its mutable state is one nullable pointer, so "already superseded" *is* the concurrency conflict and answers 409. The link is written with `AND superseded_by_id IS NULL` in the `WHERE` clause, with `uq_document_superseded_by` catching the same race from the other side.
- Supersession is **audited with both sensitivities**, so "was anything declassified?" is answerable from the append-only trail without joining back to rows that may have moved since.

- **Since `0045` the level can also go up without a new version** (Devguru, 2027-01-02): a founder or an admin closes a document that was filed too low, with a reason. Newer versions below that level close with it, so the order of levels in a chain holds. A version that is being filed meanwhile at the old level is refused with 409. A trigger on `document` and `chunk` refuses a lower level, whoever asks.

**Status:** Accepted (P4, `0024_document_version`). This is the *implementation* of one P4 work item and does **not** claim P4's exit gate — see `ROADMAP.md`.

## ADR-018 — A withheld item is a count when the view claims to be complete, and erased when it does not

**Decision:** A collection filtered by clearance follows exactly one of two disciplines, and which one is **a property of the claim the collection makes**, not of the caller, the object, or the author's taste.

> **Disclose a count** when a reader would otherwise mistake a partial view for a complete one.
> **Erase** when the collection makes no completeness claim.

The discriminator is whether a reader will *act on what is shown as if it were the whole*. Where each existing surface lands:

| Surface | The claim it makes | Discipline |
|---|---|---|
| `callosum.retrieve.answer` | "this is the answer to your question" | **count** |
| `meridian.documents.version_chain` | "this is the history of this document" | **count** |
| `meridian.packs` — a published board pack | "this is the material for this meeting" | **count** |
| `meridian.documents.list_documents` | a browse view over everything filed | erase |
| `meridian.documents.list_quarantine` | a browse view over refused extractions | erase |
| `meridian.meetings.meeting_material` | "this is the material for this meeting" | **count** |
| `meridian.graph.read_graph` | "this is what the record says", so a missing OPPOSED edge would read as "nobody opposed" (added 2026-12-23, #100) | **count** |
| `meridian.notes.list_notes` | "this is what was captured from the meeting" (added 2026-12-23, P6-A) | **count** |
| `meridian.facts.list_facts` | "this is what is waiting for approval", so an empty list would read as "everything is reviewed" (added 2026-12-24) | **count** |
| Positions on a decision (`withheld_stances`) | "this is where the board stood", so a hidden objection would read as nobody objecting (added 2026-12-23, `0034`) | **count** |
| Open commitments in `meridian.prep.pack_review` | "this is what is still open before you publish" (added 2026-12-23, `0034`) | **count** |
| `list_decisions`, `list_commitments`, `list_resolutions` | browse views over the record (added 2026-12-23, `0034`) | erase |
| `list_topics` | the choices of a filter on that view (added 2027-01-02, `0040`) | erase |
| `meridian.decisions.decision_record` | "this is the whole decision": its evidence, commitments and successor (added 2027-01-02, `0040`) | **count** |
| `meridian.facts.list_rejected` | "this is what was rejected" (added 2027-01-02, `0040`) | **count** |
| `meridian.decisions.decisions_without_work` | "these passed decisions still need work" (added 2027-01-02, `0041`). Work above the reader counts as work, so they are never told there is none | **count** |
| Changed commitments in `meridian.prep.pack_review` | "this is what changed since the last meeting" (added 2027-01-02, `0041`) | **count** |
| `my_commitments` | a to-do list of the caller's own work, drawn only when it has something (added 2027-01-02, `0041`) | erase |
| `meridian.agenda` lists | "this is the whole meeting". A hidden item would show anyway, as a gap in the positions and the total time, so it reads "Restricted item" in its place (added 2026-12-23, `0034`) | **marked in place** |

**Alternatives:** (a) count everywhere, reading `rules.md` §2 literally; (b) erase everywhere, following `packs`' argument that a count is "the same disclosure, just quieter"; (c) leave it per-author, which is the status quo; (d) let the caller ask for the count via a query parameter.

**Why:**

- **(a) over-reads §2, and §2 has a scope its wording lost.** The count rule was written for **retrieval**. `src/callosum/retrieve.py:277` runs the same search twice — once with the clearance filter, once without — for the sole purpose of learning how many were withheld, and the prompt at `retrieve.py:501` instructs the model to say the answer may be incomplete. That cost is paid because an *answer* is a completeness claim: a founder reading "three sources say X" and acting on it is harmed by not knowing two more were withheld. A browse list makes no such claim, and adding a count to `/documents` would tell every investor exactly how much material the board holds above them — a standing measurement of the confidential corpus, refreshed on every page load, bought for no reader benefit.
- **(b) is wrong for the reason it gives.** `packs._fetch_items_for_packs` argues that returning a count "is the same disclosure as returning a placeholder, just quieter". It is the opposite: quietness is precisely the difference. **Position holes are a covert channel** — a reader shown items at `[2, 3]` infers a hidden item *and* its rank, unbounded and unlabelled, and the system never acknowledged disclosing anything. A `withheld: 2` is bounded, deliberate, and auditable. Renumbering the positions is therefore **correct and stays**; what was missing was the loud version alongside it.
- **(c) is how the contradiction arose.** Two competent authors reached opposite conclusions in the same phase because neither had a rule to apply, and each wrote a persuasive docstring defending the local choice. The next mixed-clearance collection would have been another coin flip. A rule nobody wrote down is not a rule.
- **(d) makes disclosure a caller preference.** The count is either safe to emit or it is not; a parameter means the server has no position, and the first client to default it wrong sets the policy.

**Consequences, stated rather than discovered later:**

- **§2 of `rules.md` is amended under this date**, narrowing the count rule to the claim-bearing surfaces it was written for. It is amended rather than reinterpreted: a rule that quietly stops meaning what it says is the failure §4 already names.
- **A pack's `withheld_items` reveals that a meeting has material a reader cannot see.** That is the intended disclosure, not a leak: a director preparing from a published pack must know the pack is not all of it. It is a count only — never a title, an id, a date, or a position.
- **The rule is enforced by test, not by review.** `tests/test_p4_leak_sweep.py` fails any clearance-filtered collection that neither exposes a count nor is named on the erase list, so a new collection must make the choice explicitly. A rule with no failing case is documentation.
- **"Completeness claim" is a judgement, and the table above is the record of it.** A future surface that is genuinely ambiguous belongs in this table by amendment, not resolved silently in a docstring.
- A **draft** pack is still assembling and claims nothing; it carries the count anyway, because a status-dependent disclosure discipline is a rule nobody will apply correctly under time pressure.

**Status:** Accepted (P4). Names an existing rule and corrects one surface; does **not** claim P4's exit gate.

## ADR-019 — A non-approver's membership grant is a request in its own table, and its authority is re-checked when it is signed

**Decision:** A grant by any role other than `founder` or `admin` does not take effect when it is submitted. It is recorded as a row in a **new `membership_request` table** (migration `0031`) and becomes a membership only when an active founder or admin of the same workspace approves it. Three things follow, and each is a decision rather than an implementation detail:

1. **The pending state is not on the `membership` row.** `membership` is untouched until approval, so a pending request is not a membership in any state — `identity.resolve_*` is unchanged by this ADR.
2. **The requester's authority is re-validated at approval time**, not trusted from the moment of filing. An approver may not sign a request whose requester has since been revoked, or demoted below the role they asked to grant.
3. **The approver may not be the requester** (#225's named requirement), and every refusal in the flow is distinguishable at the HTTP boundary — 403 for "not your call", 409 for "the state says no".

**Origin:** the maintainer's requirement, given while signing the P4 exit gate (#224, 2026-10-08) and recorded in #225: *"investors adding investors is fine but also need permission from another person like manager of this workspace."* Clarified in the same session: the approver is an active `founder` or `admin`, those two grant directly, and every other role keeps its existing anti-escalation ceiling **and** needs the second signature. The maintainer chose "pass now, build it later" over failing the gate, so this is a follow-up to an accepted phase, not a gate condition.

**Alternatives:** (a) a `pending` state on `membership` that readers filter out — the shape #225 itself sketched; (b) a nullable `approved_by` column on `membership`, with `active` meaning "approved and live"; (c) approval as a pure policy check with no stored request — refuse the non-approver outright and make them ask a founder to perform the grant; (d) store the request, but treat approval as the approver's own act and skip re-validating the requester; (e) let any member approve, relying on anti-escalation alone.

**Why:**

- **(a) hands the least privileged role a way to suspend the most privileged.** This is the argument that decided the ADR, and it is not a stylistic objection. `grant_membership` is an **upsert** on `(principal_id, workspace_id)` — it changes an existing member's role as readily as it adds a new one — and anti-escalation checks only the role being *requested* against the actor's clearance, never the target's current standing. So an investor (clearance 1) may legitimately request `observer` (0) for anybody in the workspace, including an active founder. Under (a) the pending marker would have to be written onto the founder's existing row, and whatever value makes `resolve_*` ignore it would deactivate them until somebody answered the request. A requirement added to *narrow* what a non-admin can do would have issued a new weapon. `tests/test_membership_approval.py::test_filing_a_request_about_an_active_member_does_not_touch_their_membership` is the regression test for the design that was not chosen.
- **(a) also relies on a filter being remembered forever.** "Pending is a membership that readers exclude" is one `AND` away from being false. `_PRINCIPAL_WITH_ACTIVE_MEMBERSHIP` in `callosum/identity.py` is the single query that decides who a caller is and at what clearance; every authorization path in the product depends on it. A separate table makes "pending cannot read" true because there is nothing to read, which is a stronger claim than "pending is filtered out", and it is why this ADR changes `identity.py` not at all.
- **(b) is (a) with extra steps.** The upsert problem is unchanged: a second grant still overwrites the row that is already there. It additionally overloads `active`, which already means "revoked or not" — two unrelated lifecycles on one boolean, and the last-member guard (#185) reads it.
- **(c) loses the record of who asked.** It is genuinely simpler and it was close: refuse the non-approver, let them message a founder out of band. It was rejected because the audit trail is the product. The whole point of the requirement is that two people are involved in a grant; (c) records only the one who clicked, and the request — the attempt, the proposed role, the person proposed — exists nowhere. A request nobody approves also disappears entirely, and an unanswered attempt to widen access is exactly the kind of thing a board's memory should keep. So the flow is audited at **filing**, not only at decision.
- **(d) makes revocation unable to retract.** This is the subtlest of the five and the one most likely to be "simplified" back in later, so the reasoning is written at `approve_membership_request()` as well as here. The tempting reading is that an approver is a founder at clearance 4 who could have granted the role outright, so approval is their own act and the requester's current state is irrelevant. #225's wording refuses that reading in one clause: *"the grant does not take effect until a founder/admin approves it."* **The grant** — the requester's. The approver co-signs somebody else's act. Under (d), revoking a member for cause leaves their pending requests live, to be signed days later by an approver working a queue with no reason to know the requester is gone; and demoting someone leaves approvable the very request the demotion was meant to prevent. The cost of re-validating is a queue entry that can expire; the cost of not re-validating is an authority that cannot be withdrawn. This is ADR-012's rule — authorization is re-derived, never carried — applied across time instead of across a redirect.
- **(e) is the status quo the maintainer rejected.** Anti-escalation alone is what produced the §4 note in the P4 gate packet ("who may grant is anti-escalation only, not founder-only") that prompted the requirement.

**Consequences, stated rather than discovered later:**

- **`POST /api/membership` answers 200 or 202.** 200 means live, with the body unchanged from before this ADR so existing clients keep working; 202 means filed, and the body is the request. The distinction is carried by the **status code**, not by a field, because a client that never added the field check would otherwise report a pending request as a completed grant — the one failure a confirmation of access must not produce.
- **`reject` is structurally required, not a convenience.** `uq_membership_request_pending` permits one open request per principal per workspace — which bounds the queue a non-approver could otherwise flood — and therefore a request nobody answers would block the grant path for that principal permanently. Rejection is the exit. It is deliberately the *lax* side of the pair: a stale request that can no longer be approved can still be rejected, or the thing that made it unapprovable would make it immortal.
- **Approval writes two audit events.** One against `membership` (actor: the approver; payload names the requester and the request) answering "how did this person get access", one against `membership_request` answering "what happened to request X". One row cannot serve both without making the queue's history readable only by scanning membership payloads.
- **A requester cannot withdraw their own request.** `reject` is approver-only, which is fail-closed and additive to widen later. It is a real gap in the flow, recorded here rather than left to be rediscovered.
- **The approval queue is all-or-nothing, and ADR-018 does not reach it.** `list_pending_requests` takes no `clearance` and filters no rows: an approver sees every pending request in the workspace, a non-approver gets a 403. There is no partial view to mistake for a complete one, which is the harm ADR-018 addresses. Whether a non-approver may see requests *about themselves* is a second disclosure rule nobody has decided, adjacent to **D7** (who may read the audit trail) — which ADR-016's own argument also waits on. Fail closed until it is taken.
- **`_APPROVER_ROLES` is enumerated, not derived from clearance.** `founder` and `admin` are also the only two roles at clearance 4, so a threshold would agree today and diverge silently the first time another clearance-4 role is added. `identity.ROLE_TO_CLEARANCE`'s own note already states the distinction this rests on: `admin` "carries clearance 4 *and* separately carries membership-management authority — the two are distinct grants on one role." `tests/test_membership_approval_policy.py` pins both the set and the coincidence, so a future divergence surfaces as a failure rather than as an inherited assumption.
- **An admin may still demote a founder directly, and a grant still ignores the target's current clearance.** This ADR narrows *who may grant without a second signature*; it does not add a target-side check to `grant_membership`, which remains asymmetric with `revoke_membership` (that one does compare against the target's current clearance). The approval requirement reduces the blast radius — every non-approver's demotion now needs a founder or admin to sign it — but it does not close the hole for approvers themselves. Raised separately rather than folded in here, because whether an admin may demote a founder is a governance decision for the maintainer, not an implementation choice.

**Status:** Accepted (follow-up to P4, which was accepted 2026-10-08). Implements the maintainer's requirement in #225. Does not re-open or re-claim any gate.

## ADR-020 — A document's text may be read in Meridian by whoever is cleared for all of it

**Decision:** `GET /api/documents/{id}/text` returns the text of one document. The caller must be cleared for the document **and for every passage of it**; anyone else gets the 404 that a missing document gives. No list, search or other read returns the text.

**Origin:** Until now no surface returned `raw_text` (`meridian/documents.py`, invariant 1, P4). Reviewers of the redesigned frontend kept saying that a quote cannot be judged without the lines round it, and that a person approving a fact had to open the original elsewhere. Devguru decided on 2026-12-26 that people may read a document's text when their role allows that document.

**Alternatives:** (a) keep the text out of the product; (b) send only the lines round a quote; (c) send the text with the restricted passages cut out.

**Why:** (a) asks a person to sign a fact they cannot check. (b) is the same disclosure in more requests, since a caller could walk the document quote by quote. (c) shows where a withheld passage stands, which `rules.md` §2 forbids. The clearance that already decides who sees a document's title and quotes decides this too, so nobody gains a document they could not see before.

**Consequences:** The filter is in the SQL, before anything is read. The response is `no-store`. Reading a document is **not** recorded in the audit trail, as with every other read. Lowering a document's sensitivity stays impossible (ADR-017), so filing it at the right level matters more than before. One filed too low can be closed since `0045`, but whoever has read it has read it.

**Status:** Accepted by Devguru, 2026-12-26.

## ADR-021 — A person is created by an invitation, never by a login alone

**Decision:** A founder or an admin invites one email address to one role and sends the link themselves. Whoever opens it, presses Join and signs in with that address, verified by the login provider, joins. The person, their login and their membership are written together or not at all. Everybody else who signs in without an account is refused as before (ADR-011).

**Origin:** P6.5-B. A new person had to be added to the database by hand, and IDs were copied between people.

**Alternatives:** (a) whoever holds the link may use it; (b) open sign-up; (c) link a new login to an existing person with the same email.

**Why:** (a) lets a forwarded link put a stranger on a board. (b) is what ADR-011 refused. (c) is what ADR-010 refused: addresses are given to new people, and the second holder would open every company of the first. They are told to sign in the old way instead.

**Consequences:**
- The link holds 256 random bits, after the `#`, which a browser does not send, so it is in no server log. The database has only its hash, and the runtime role cannot read that.
- The runtime role still cannot insert people or logins. `accept_invitation()` (`0039`) does, and takes the role, the company and the name from the invitation.
- A link works once, for 7 days. It stops when it is withdrawn or replaced, when its sender may no longer invite (ADR-019), and when the person's access is removed.
- It never changes the role of somebody who already has access.
- The login provider must send `email` and `email_verified: true`. One that does not cannot be used for invitations.
- An operator invites the first founder of a new company: `python -m meridian.invitations`. That link works only while the company has nobody.
- Landing in the company after joining is not a guess (ADR-012): the button named it.

**Status:** Accepted by both maintainers: Devguru, 2027-01-01, who reports Raghav's agreement. Built.
