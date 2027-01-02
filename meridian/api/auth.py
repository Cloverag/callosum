"""OIDC login, callback and logout (P3, CP-A/A3 — ADR-009, ADR-010, ADR-011).

Keycloak is the reference provider, but nothing here is Keycloak-specific: endpoints
are discovered from `{issuer}/.well-known/openid-configuration`, so swapping in Auth0,
Okta or Entra is configuration rather than code.

The flow, and where each ADR lands:

    GET /auth/login     -> redirect to the provider
    GET /auth/callback  <- provider returns a code
                           authlib exchanges it and VALIDATES the id_token
                           `sub` -> principal_id            (ADR-010)
                           unprovisioned subject -> 403      (ADR-011), unless they
                           came by an invitation             (ADR-021)
                           identity written to the session   (ADR-009)
                           anything else -> a page that says what went wrong, never an error as text
    POST /auth/logout   -> clear the session
    GET  /auth/other-account -> sign out at the provider, to come back as somebody else
    GET  /auth/me       -> who the session says you are

**No workspace is selected here.** A successful login leaves the session holding an
identity and nothing else; choosing a workspace is A4, and it is a separate step
precisely because a principal may hold several memberships and must not be guessed
into one (ADR-012).

**Nothing in this module resolves clearance.** It maps a subject to a principal id and
stops. Clearance comes from a membership, per request, once a workspace exists.
"""

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Annotated, Any
from urllib.parse import urlencode, urljoin

import httpx
from fastapi import APIRouter, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, StringConstraints

from callosum import store
from callosum.identity import IdentityNotProvisioned, PrincipalNotFound, resolve_identity
from meridian import invitations, profiles
from meridian.api import deps
from meridian.api import session as sess
from meridian.api.config import ApiSettings, api_settings
from meridian.tenancy import WorkspaceRequired

# authlib is slow to import and only a server with OIDC configured needs it. `main.py` calls
# `build_oauth` while starting, so on such a server a missing package still stops the start.
if TYPE_CHECKING:
    from authlib.integrations.starlette_client import OAuth

log = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

#: Registration name for the provider inside authlib's registry.
_OIDC = "meridian_oidc"


def build_oauth(settings: ApiSettings) -> "OAuth":
    """Registers the provider from its discovery document.

    Discovery rather than hard-coded endpoints: it keeps this provider-agnostic, and
    it means the JWKS URL used to verify id_token signatures comes from the issuer
    rather than from our configuration — one fewer thing to get wrong.
    """
    from authlib.integrations.starlette_client import OAuth

    oauth = OAuth()
    oauth.register(
        name=_OIDC,
        server_metadata_url=f"{settings.oidc_issuer.rstrip('/')}/.well-known/openid-configuration",
        client_id=settings.oidc_client_id,
        client_secret=settings.oidc_client_secret,
        client_kwargs={
            "scope": settings.oidc_scopes,
            # PKCE. The Keycloak client in keycloak/realm-dev.json sets
            # `pkce.code.challenge.method: S256`, which makes the provider *require*
            # a code challenge — without this the redirect omits one and Keycloak
            # rejects the exchange. Found by running the flow against a live realm;
            # a stubbed client cannot surface a provider-side requirement.
            #
            # Worth having regardless of the provider: it binds the authorization
            # code to the session that requested it, so an intercepted code is
            # useless to anyone else.
            "code_challenge_method": "S256",
        },
    )
    return oauth


def _client(request: Request):
    """The registered OIDC client, or a 503 if auth was never configured.

    503 rather than 500: an unconfigured issuer is a deployment state, not a bug, and
    it should read as "this server cannot do that yet" rather than as a crash.
    """
    oauth: "OAuth | None" = getattr(request.app.state, "oauth", None)
    if oauth is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured on this server.",
        )
    return oauth.create_client(_OIDC)


def _back(why: str) -> RedirectResponse:
    """To the sign-in screen, which says why (`SIGN_IN_TROUBLE` in `session-gate.tsx`).

    The browser shows what these routes answer as a page, so an error in JSON was the end of the road.
    """
    return RedirectResponse(url=f"/dashboard?signin={why}", status_code=status.HTTP_303_SEE_OTHER)


#: The provider does not answer, or not with what OpenID Connect promises.
_UNREACHABLE = (httpx.HTTPError, ValueError)


@router.get("/login")
async def login(request: Request, join: bool = False):
    """Starts the authorization-code flow. `join`: from the page of an invitation.

    `authorize_redirect` puts the `state` and PKCE verifier in the session, which is
    what the callback checks the provider's response against. That is why the session
    middleware has to be installed even for an anonymous request.
    """
    client = _client(request)
    settings = api_settings()
    # Somebody joining may be signed in to the provider with another address than the invited one.
    # Without this it would answer with that account every time, and never ask.
    fresh = {"prompt": "login"} if join else {}
    if not join:
        # Said yes to, and then left. It must not catch the next person who signs in here.
        request.session.pop(sess.INVITATION, None)
    try:
        return await client.authorize_redirect(request, settings.oidc_redirect_url, **fresh)
    except _UNREACHABLE:
        log.exception("the login provider could not be reached")
        return _back("down")


@router.get("/other-account")
async def other_account(request: Request):
    """Signs out at the login provider, which otherwise answers with the same person every time.

    `logout` leaves that session alone, because other applications may share it. This is for who asks:
    on a shared computer, or signed in with the wrong account. Meridian's own session is not touched, so
    another site that links here ends nothing.
    """
    client = _client(request)
    settings = api_settings()
    try:
        end = (await client.load_server_metadata()).get("end_session_endpoint")
        if not end:  # not every provider has one; these let the person choose
            return await client.authorize_redirect(request, settings.oidc_redirect_url, prompt="select_account")
    except _UNREACHABLE:
        log.exception("the login provider could not be reached")
        return _back("down")
    back = {"client_id": settings.oidc_client_id, "post_logout_redirect_uri": urljoin(settings.oidc_redirect_url, "/")}
    return RedirectResponse(url=f"{end}?{urlencode(back)}", status_code=status.HTTP_303_SEE_OTHER)


class InvitationSecret(BaseModel):
    """In the body, never in an address: addresses are logged."""

    secret: Annotated[str, StringConstraints(min_length=20, max_length=200)]


@router.post("/invitation")
def look_at_invitation(link: InvitationSecret) -> invitations.Offer:
    """What an invitation offers, for somebody who has not signed in. Changes nothing."""
    return invitations.look(link.secret)


@router.post("/invitation/accept")
def accept_invitation(link: InvitationSecret, request: Request) -> invitations.Offer:
    """Keeps the invitation for the sign-in that follows. Nobody joins before `/auth/callback`."""
    offer = invitations.look(link.secret)
    request.session[sess.INVITATION] = link.secret
    return offer


async def _join(request: Request, secret: str, claims: dict[str, Any], issuer: str, subject: str) -> RedirectResponse:
    """Uses an invitation for the login that was just validated. This, and no login alone, makes a person (ADR-021)."""
    # Only `true` will do: an address nobody verified is one anybody can claim.
    if claims.get("email_verified") is not True or not isinstance(claims.get("email"), str):
        outcome = "unverified"
    else:
        done = await run_in_threadpool(
            invitations.accept, secret, provider=issuer, subject=subject, email=claims["email"]
        )
        outcome = done.outcome
        if done.principal_id and done.workspace_id:
            sess.establish(request.session, principal_id=done.principal_id, provider=issuer, subject=subject)
            # Not a guess (ADR-012): they pressed a button that named this company.
            sess.select_workspace(request.session, done.workspace_id)
            return RedirectResponse(url="/", status_code=status.HTTP_303_SEE_OTHER)
    return RedirectResponse(url=f"/join?problem={outcome}", status_code=status.HTTP_303_SEE_OTHER)


@router.get("/callback")
async def callback(request: Request):
    """Completes the flow and establishes the session.

    `authorize_access_token` does the exchange **and** validates the id_token —
    signature against the issuer's JWKS, plus `iss`, `aud`, `exp` and the `nonce`. The
    claims are only trusted after that returns.
    """
    client = _client(request)
    settings = api_settings()
    from authlib.integrations.starlette_client import OAuthError  # loaded by `build_oauth`
    from joserfc.errors import JoseError

    try:
        token = await client.authorize_access_token(request)
    except OAuthError as exc:
        # Sign in pressed in two tabs, the Back button, a code used twice, or the person said no.
        log.info("sign-in did not finish: %s", exc.error)
        if request.session.pop(sess.INVITATION, None):
            return RedirectResponse(url="/join?problem=again", status_code=status.HTTP_303_SEE_OTHER)
        # Whoever is signed in already has what they wanted.
        return _back("failed") if sess.read(request.session) is None else RedirectResponse(url="/", status_code=303)
    except JoseError:
        # Its token is out of date, signed by somebody else or meant for another server: often a clock that is wrong.
        log.exception("the login provider's token was not accepted")
        request.session.pop(sess.INVITATION, None)
        return _back("failed")
    except _UNREACHABLE:
        log.exception("the login provider could not be reached")
        return _back("down")

    claims: dict[str, Any] = token.get("userinfo") or {}
    subject = claims.get("sub")
    issuer = claims.get("iss") or settings.oidc_issuer

    if not subject:
        # Every OIDC provider must return `sub`. Its absence means the token is not
        # what we think it is, and continuing would mean authenticating nobody.
        log.error("the login provider returned no subject claim")
        return _back("failed")

    if secret := request.session.pop(sess.INVITATION, None):
        return await _join(request, secret, claims, issuer, subject)

    # The issuer is taken from the VALIDATED token, not from configuration, so the
    # (provider, subject) pair stored is the one the provider actually asserted.
    def _resolve() -> str:
        # `principal_identity` has no tenant column and no RLS (ADR-010) — login runs
        # before a workspace exists, so the workspace passed here is incidental and
        # scopes nothing. It is required only because `store.pg` takes one.
        with store.pg(store.DEFAULT_WORKSPACE_ID) as conn:
            return resolve_identity(conn, issuer, subject)

    # psycopg is blocking; on the event loop a slow database would stall every
    # request in the process, so run it on the thread pool (#249 finding 18).
    try:
        principal_id = await run_in_threadpool(_resolve)
    except IdentityNotProvisioned:
        # ADR-011 and ADR-021. The provider authenticated them; this system has no record
        # of them, and a login without an invitation does not create one. Safe to be specific: they proved
        # control of this subject, so they learn only about their own account.
        sess.clear(request.session)  # or the page would show whoever was signed in here before
        return _back("unknown")

    sess.establish(request.session, principal_id=str(principal_id), provider=issuer, subject=subject)

    # A workspace is NOT selected here (ADR-012). The next step is A4.
    return RedirectResponse(url="/", status_code=status.HTTP_303_SEE_OTHER)


@router.post("/logout")
async def logout(request: Request):
    """Ends the local session.

    Deliberately does not perform provider-side single logout. Ending the Keycloak SSO
    session too would sign the user out of every application sharing that realm. The
    screen that follows says so, and offers it (`other_account`).
    """
    sess.clear(request.session)
    return JSONResponse({"status": "logged_out"})


@router.get("/me")
async def me(request: Request):
    """What the session claims, with no authorization attached.

    Returns the identity and the selected workspace if there is one. It deliberately
    does **not** return clearance: clearance is per-workspace, resolved per request,
    and reporting it from a session read would be reporting a cached authorization.
    """
    current = sess.read(request.session)
    if current is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated.")

    return {
        "principal_id": current.principal_id,
        "provider": current.provider,
        "workspace_id": current.workspace_id,
        "workspace_selected": current.workspace_id is not None,
    }


class WorkspaceSelection(BaseModel):
    """The workspace a caller is choosing to act in.

    A body rather than a path or query parameter, deliberately. ADR-013 forbids
    `workspace_id` as an input to any *resource* endpoint — this is the one place a
    workspace is named by the client, and it is named in order to be **verified**,
    not to be trusted. Every endpoint downstream takes it from the session.
    """

    workspace_id: str


#: Floor that both outcomes of a workspace selection are padded up to, in seconds.
#: Chosen to sit well above a local membership round trip without being perceptible.
_SELECTION_FLOOR_SECONDS = 0.2


async def _pad_to_floor(started: float) -> None:
    """Hold a workspace selection open until `_SELECTION_FLOOR_SECONDS` have passed.

    The uniform 403 keeps the *content* of a refusal from naming which workspaces
    exist. It does not cover how long the refusal took: "not a member" can return
    before the row lookup that a successful selection completes, and a caller timing
    the difference gets the answer the message withholds.

    **Applied to both outcomes, deliberately.** Padding only the failure path makes
    failures uniformly slower than successes, which is a clearer signal than the one
    it set out to hide.

    **This is a floor, not constant time, and the distinction is the limitation.** It
    hides a difference only while both paths finish inside the floor. It would not
    survive a workspace whose membership check is genuinely slow, and it does nothing
    about timing further up the stack. `await` rather than `time.sleep` because this
    endpoint is async and a blocking sleep would stall every other request on the
    event loop — turning a privacy measure into a denial-of-service lever.
    """
    remaining = _SELECTION_FLOOR_SECONDS - (time.monotonic() - started)
    if remaining > 0:
        await asyncio.sleep(remaining)


@router.post("/workspace")
async def select_workspace(request: Request, selection: WorkspaceSelection):
    """Chooses a workspace for this session, after verifying membership (ADR-012).

    Selection is separate from identity resolution on purpose: a principal may hold
    several memberships, and being guessed into one of them is how a founder ends up
    reading the wrong board's papers. Login establishes who you are; this establishes
    where you are acting.

    **Verification, not enumeration.** `membership` and `workspace` are both
    RLS-scoped to `app.workspace_id`, so the runtime role can never list the
    workspaces a principal belongs to — it can only be asked about one at a time.
    That is a P1 property and this endpoint works with it rather than around it.

    Membership is checked through the same `resolve_principal_by_id()` every request
    uses. Nothing is cached as a result: the check here stops an unauthorized
    *selection*, and the per-request check stops an authorized selection from
    outliving the membership behind it.
    """
    current = deps.current_session(request)
    started = time.monotonic()

    try:
        principal = await run_in_threadpool(
            deps.verify_membership, current.principal_id, selection.workspace_id
        )
    except WorkspaceRequired as exc:
        await _pad_to_floor(started)
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "invalid", "detail": str(exc)},
        ) from exc
    except PrincipalNotFound as exc:
        # Uniform refusal. "Not a member", "membership revoked" and "no such
        # workspace" are one answer — otherwise this endpoint becomes a probe for
        # which workspaces exist.
        await _pad_to_floor(started)
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail={"code": deps.FORBIDDEN, "detail": "Not available to you."},
        ) from exc

    await _pad_to_floor(started)
    sess.select_workspace(request.session, selection.workspace_id)

    # The clearance is reported from the resolution that just happened, not stored.
    # Telling the caller what they can see is useful; remembering it is not.
    return {
        "workspace_id": principal.workspace_id,
        "clearance": principal.clearance,
        "role": principal.role,
    }


@router.get("/context")
def context(principal: deps.CurrentPrincipal, current: deps.CurrentSession):
    """The caller's live authorization context, re-derived for this request.

    Every field here comes from the database on this call. The session contributed
    only a `principal_id` and a workspace choice; clearance and role were resolved
    from the current membership, which is why revoking one takes effect here
    immediately rather than at session expiry.
    """
    company, person = profiles.read(workspace_id=principal.workspace_id, principal_id=str(principal.id))
    return {
        "principal_id": str(principal.id),
        "name": principal.name,
        "role": principal.role,
        "clearance": principal.clearance,
        "workspace_id": principal.workspace_id,
        "can_edit": deps.may_edit(current, principal),
        # Everybody may change their own details, except in the demo, where one person is shared by all.
        "can_edit_self": current.provider != deps.DEMO_PROVIDER,
        "job_title": person.job_title,
        "time_zone": person.time_zone,
        "company": company,
    }
