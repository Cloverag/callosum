"""Coverage for the HTTP error taxonomy (`meridian/api/errors.py`, P3 §5.3).

Pure mapping tests — no database, no HTTP server.

The load-bearing test is `test_every_domain_exception_maps`, which discovers the
exception classes by walking the modules rather than listing them. A hand-written list
would go stale the first time a checkpoint adds an aggregate, and the failure mode of a
stale taxonomy is a 500 where a 409 belonged.
"""

import inspect
import socket

import pytest
from fastapi import FastAPI
from starlette.testclient import TestClient

from callosum import store
from callosum.config import settings
from callosum.identity import IdentityNotProvisioned, PrincipalNotFound
from meridian import (
    agenda,
    audit,
    board_members,
    commitments,
    decisions,
    meetings,
    minutes,
    packs,
    resolutions,
    workspaces,
)
from meridian.api.errors import (
    BAD_WORKSPACE,
    CONFLICT,
    COVERED_MODULES,
    FORBIDDEN,
    INVALID,
    NOT_FOUND,
    STALE,
    ApiError,
    classify,
    install_exception_handlers,
    status_for,
)
from meridian.tenancy import WorkspaceRequired


def _domain_exceptions(module) -> list[type[BaseException]]:
    """Every exception class *defined in* this module (not imported into it)."""
    return [
        obj
        for _, obj in inspect.getmembers(module, inspect.isclass)
        if issubclass(obj, BaseException) and obj.__module__ == module.__name__
    ]


class TestCompleteness:
    def test_the_modules_actually_define_exceptions(self):
        # Guards the guard: if the discovery helper silently found nothing, the
        # completeness test below would pass vacuously.
        total = sum(len(_domain_exceptions(m)) for m in COVERED_MODULES)
        assert total >= 40, f"expected the P2 aggregates' exception classes, found {total}"

    @pytest.mark.parametrize("module", COVERED_MODULES, ids=lambda m: m.__name__)
    def test_every_domain_exception_maps(self, module):
        """No domain exception may fall through to a 500.

        Discovered by walking the module, so a new aggregate's exceptions are covered
        the day they are written — or this fails and says which one is not.
        """
        for exc_type in _domain_exceptions(module):
            mapped = classify(exc_type("something went wrong"))
            assert mapped.status != 500, (
                f"{module.__name__}.{exc_type.__name__} falls through to 500; "
                "add it to _EXPLICIT or give it a conventional name"
            )
            assert 400 <= mapped.status < 500

    @pytest.mark.parametrize("module", COVERED_MODULES, ids=lambda m: m.__name__)
    def test_every_domain_exception_reaches_the_handler(self, module):
        """A mapping is no use unregistered: the exception escapes and the client gets a 500."""
        app = FastAPI()
        install_exception_handlers(app)
        for exc_type in _domain_exceptions(module):
            assert any(base in app.exception_handlers for base in exc_type.__mro__), (
                f"{module.__name__}.{exc_type.__name__} has no handler; add its base class to "
                "install_exception_handlers"
            )

    def test_the_base_error_classes_map_too(self):
        """`DecisionError` and friends are raised by nothing directly, but a handler
        catching a base class must still get a sane status rather than a 500."""
        for module in COVERED_MODULES:
            for exc_type in _domain_exceptions(module):
                if exc_type.__name__.endswith("Error") and "Validation" not in exc_type.__name__:
                    assert classify(exc_type("x")).status != 500


class TestStaleIsA409:
    """The mapping the frontend depends on most.

    A stale write is retryable — refetch, re-apply, resubmit. A 500 would tell the UI
    nothing was wrong with the request, and a 400 would tell it not to retry. Only 409
    says "your copy is out of date", which is the one thing that is true.
    """

    @pytest.mark.parametrize(
        "exc",
        [
            meetings.StaleMeetingError("meeting x: expected version 3, current 4"),
            agenda.StaleAgendaItemError("x"),
            packs.StaleBoardPackError("x"),
            minutes.StaleMinutesError("x"),
            decisions.StaleDecisionError("x"),
            board_members.StaleBoardMemberError("x"),
            resolutions.StaleResolutionError("x"),
            commitments.StaleCommitmentError("x"),
        ],
        ids=lambda e: type(e).__name__,
    )
    def test_every_stale_exception_is_409(self, exc):
        mapped = classify(exc)
        assert mapped.status == 409
        assert mapped.code == STALE

    def test_the_version_detail_survives(self):
        """The client needs the numbers to decide what to refetch."""
        exc = meetings.StaleMeetingError("meeting x: expected version 3, current 4")
        assert "expected version 3, current 4" in classify(exc).detail


class TestAnIllegalTransitionIsA409Everywhere:
    """Closes #97.

    `decisions` used to raise `DecisionValidationError` for an illegal move, making it
    the only module where the same event was a 422. Three modules already answered 409
    — `meetings` via the explicit `InvalidTransition` rule, `resolutions` and
    `commitments` via their `*Locked*` suffix — so the outlier was fixed rather than
    the majority.

    **Why 409 is the right answer and 422 is actively misleading.** The two statuses
    tell a client to do opposite things:

    - **422** — change something and resend. A missing field, a bad enum, an unmet
      invariant of the target state (`scheduled` without a time window: supply one).
    - **409** — re-read and reconsider. A stale version, a locked parent, a move the
      state machine does not allow.

    An illegal transition has no input to correct. A client told 422 would fix nothing,
    resend, and be refused identically forever.

    This is parametrised over the modules that *have* a lifecycle rather than asserted
    once, because the bug was a single module drifting from the convention and a test
    that checked one module is how it stayed hidden.
    """

    @pytest.mark.parametrize(
        "exc",
        [
            meetings.InvalidTransition("draft -> completed is not an allowed transition"),
            decisions.DecisionLockedError("cannot transition decision from 'rejected' to 'proposed'"),
            resolutions.ResolutionLockedError("cannot move a resolution from 'adopted' to 'draft'"),
            commitments.CommitmentLockedError("cannot update a commitment in terminal status"),
        ],
        ids=lambda e: type(e).__name__,
    )
    def test_every_illegal_transition_is_409(self, exc):
        assert classify(exc).status == 409

    def test_decisions_no_longer_answers_422(self):
        """The specific regression. If someone reinstates `DecisionValidationError`
        here, this fails rather than the inconsistency quietly returning.
        """
        exc = decisions.DecisionLockedError("cannot transition decision from 'x' to 'y'")
        assert classify(exc).status == 409, "decisions has drifted back to 422 (#97)"

    def test_an_unmet_invariant_is_still_422(self):
        """The other half of the distinction, so the fix does not overshoot.

        Scheduling a meeting with no time window is a legal *move* whose target state
        has an unmet requirement. There genuinely is something for the caller to supply,
        so it stays 422.
        """
        exc = meetings.MeetingValidationError(
            "cannot move to 'scheduled' without scheduled_start and scheduled_end"
        )
        assert classify(exc).status == 422


class TestTheOtherStatuses:
    @pytest.mark.parametrize(
        "exc,status,code",
        [
            (meetings.MeetingNotFound("x"), 404, NOT_FOUND),
            (resolutions.ResolutionNotFound("x"), 404, NOT_FOUND),
            (commitments.CommitmentNotFound("x"), 404, NOT_FOUND),
            (packs.BoardPackLockedError("x"), 409, CONFLICT),
            (minutes.MinutesLockedError("x"), 409, CONFLICT),
            (commitments.CommitmentLockedError("x"), 409, CONFLICT),
            (meetings.InvalidTransition("draft -> completed"), 409, CONFLICT),
            (decisions.DecisionValidationError("bad"), 422, INVALID),
            (audit.AuditValidationError("bad"), 422, INVALID),
            (WorkspaceRequired("missing"), 400, BAD_WORKSPACE),
        ],
        ids=lambda v: v if isinstance(v, (int, str)) else type(v).__name__,
    )
    def test_status_and_code(self, exc, status, code):
        mapped = classify(exc)
        assert (mapped.status, mapped.code) == (status, code)

    def test_invalid_transition_is_a_conflict_despite_its_name(self):
        """It breaks the suffix convention, so it is mapped explicitly.

        "Invalid" in the name would otherwise pull it to 422, but a rejected lifecycle
        move is a conflict with current state, not a malformed request.
        """
        assert classify(meetings.InvalidTransition("x")).status == 409


class TestTheMembershipApprovalGate:
    """#225's five refusals, each at the status a client has to act on differently.

    Three of them need explicit registrations in `errors.py` and would otherwise be
    wrong rather than merely imprecise:
    `ApprovalNotAuthorizedError` and `SelfApprovalDeniedError` carry no recognised
    suffix, so pass 3 would make them 422 — telling a caller to fix a request that was
    correctly formed when the real answer is "ask somebody else to sign it". The same
    for the two `AlreadyPending` / `AlreadyDecided` conflicts.

    The other two are mapped by convention and are asserted here precisely *because*
    nothing in `errors.py` names them: `MembershipRequestNotFoundError` by the
    `NotFound` suffix, and `StaleMembershipRequestError` by the `Stale` prefix. Both
    class docstrings claim that is deliberate. If someone renames either class, the
    mapping changes with no diff in `errors.py` to review — this is where that shows up.
    """

    @pytest.mark.parametrize(
        "exc,status,code",
        [
            (workspaces.ApprovalNotAuthorizedError("x"), 403, FORBIDDEN),
            (workspaces.SelfApprovalDeniedError("x"), 403, FORBIDDEN),
            (workspaces.MembershipRequestAlreadyDecidedError("x"), 409, CONFLICT),
            (workspaces.MembershipRequestAlreadyPendingError("x"), 409, CONFLICT),
            (workspaces.MembershipRequestNotFoundError("x"), 404, NOT_FOUND),
            (workspaces.StaleMembershipRequestError("x"), 409, STALE),
        ],
        ids=lambda v: v if isinstance(v, (int, str)) else type(v).__name__,
    )
    def test_status_and_code(self, exc, status, code):
        mapped = classify(exc)
        assert (mapped.status, mapped.code) == (status, code)

    def test_the_403s_name_the_rule_and_never_a_principals_standing(self):
        """Unlike `PrincipalNotFound`, these keep their detail — see the class below for
        the contrast, and `errors.py`'s comment for why the two differ.

        What the message may say is the *rule* ("only a founder or an admin may…").
        What it may never say is whether a given principal is a member here, what the
        actor's own role is, or what the requester's was: that is the membership oracle
        `PrincipalNotFound` exists to avoid, and a 403 that leaked it would reopen the
        hole at a different endpoint.
        """
        mapped = classify(
            workspaces.ApprovalNotAuthorizedError(
                "only a founder or an admin may approve a membership request"
            )
        )
        assert mapped.detail != "Not available to you."
        assert "founder or an admin" in mapped.detail


class TestAuthorizationDoesNotExplainItself:
    """`PrincipalNotFound` conflates "no such person" with "not a member here" so it
    cannot be used as a membership oracle. Echoing its message at the HTTP boundary
    would undo that."""

    @pytest.mark.parametrize(
        "exc",
        [
            PrincipalNotFound("Raj Malhotra"),
            audit.ActorNotInWorkspace("11111111-1111-1111-1111-111111111111"),
            # Subclass of PrincipalNotFound. The taxonomy matches on isinstance, so a
            # new subclass inherits the right status without being registered — which
            # is the property that keeps the map from rotting as auth grows.
            IdentityNotProvisioned("no principal is provisioned for that identity"),
        ],
        ids=lambda e: type(e).__name__,
    )
    def test_is_403_with_a_fixed_detail(self, exc):
        mapped = classify(exc)
        assert mapped.status == 403
        assert mapped.code == FORBIDDEN
        assert mapped.detail == "Not available to you."

    def test_the_subject_never_reaches_the_client(self):
        mapped = classify(PrincipalNotFound("Raj Malhotra"))
        assert "Raj" not in mapped.detail
        assert "Raj" not in str(mapped.as_response())


class TestUnknownExceptions:
    def test_an_unexpected_exception_is_a_500_with_no_detail(self):
        # An internal message must not reach a client. The completeness test is what
        # keeps *domain* errors out of this branch.
        mapped = classify(RuntimeError("connection string: postgres://user:hunter2@db"))
        assert mapped.status == 500
        assert "hunter2" not in mapped.detail
        assert mapped.detail == "Internal error."


class TestWireShape:
    def test_response_body_is_stable(self):
        err = ApiError(409, STALE, "expected version 3, current 4")
        assert err.as_response() == {
            "error": {"code": STALE, "detail": "expected version 3, current 4"}
        }

    def test_status_for_agrees_with_classify(self):
        exc = packs.StaleBoardPackError("x")
        assert status_for(exc) == classify(exc).status


def test_every_domain_error_reaches_the_reader_as_an_answer():
    """One that is not on the list in `install_exception_handlers` is a 500 with no reason in it."""
    import importlib
    import pathlib

    from meridian.api import errors

    app = FastAPI()
    errors.install_exception_handlers(app)
    handled = tuple(c for c in app.exception_handlers if isinstance(c, type))
    missing = []
    for path in sorted(pathlib.Path(errors.__file__).parents[1].glob("*.py")):
        module = importlib.import_module(f"meridian.{path.stem}")
        missing += [
            f"{path.stem}.{name}" for name, c in vars(module).items()
            if isinstance(c, type) and issubclass(c, Exception) and c.__module__ == module.__name__
            and not issubclass(c, handled)
        ]
    assert missing == []


@pytest.mark.parametrize("path", ["/auth/context", "/api/meetings", "/api/graph"])
def test_a_database_that_is_away_is_a_plain_answer_and_not_a_crash(monkeypatch, path):
    """And it comes back soon: a database that takes the call and says nothing must not hold a worker."""
    from meridian.api.main import app

    silent = socket.create_server(("127.0.0.1", 0))  # listens, and never speaks
    monkeypatch.setattr(settings(), "postgres_app_dsn", f"postgresql://x:x@127.0.0.1:{silent.getsockname()[1]}/x")
    monkeypatch.setattr(store, "CONNECT_SECONDS", 2)
    monkeypatch.setenv("MERIDIAN_DEV_AUTO_AUTH", "true")
    monkeypatch.setenv("ENVIRONMENT", "test")
    with silent:
        answer = TestClient(app).get(path)
    assert answer.status_code == 503, answer.text
    assert answer.json()["error"]["code"] == "service_unavailable"
    assert "127.0.0.1" not in answer.text  # the driver's own words name the server
