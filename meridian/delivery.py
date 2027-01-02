"""Sends a person confirmed (P8, FR-EXEC-03): a reminder by e-mail, a task to one other system.

A row of `delivery` holds the exact words the person saw (`0041`); what is sent comes from those words
alone. Sending is three steps so that no database connection is held during the network call:
claim (`sending`, with a lease), send, record. A crash between claim and record leaves a lease that runs
out. A task is then sent again under the same key, which the other system recognises. An e-mail has no
such key, so it becomes `unclear` and waits for a person.
"""

import hashlib
import hmac
import json
import logging
import re
import smtplib
import ssl
import threading
import time
import uuid
from contextlib import suppress
from dataclasses import dataclass
from datetime import date, datetime
from email.charset import QP, Charset
from email.header import Header
from email.mime.text import MIMEText
from email.utils import formataddr, formatdate, parseaddr
from typing import NamedTuple

import httpx
import psycopg

from callosum import store
from callosum.config import settings
from callosum.identity import ROLE_TO_CLEARANCE
from meridian import audit, commitments
from meridian.api.config import api_settings
from meridian.board_members import is_one_address
from meridian.workspaces import EDITOR_ROLES

#: For one step of the network, and for a whole sending: a server that answers one byte at a time never
#: runs out of steps. Well under the lease, or a second process would take over a sending that still runs.
TIMEOUT = 10
AT_MOST = 60
#: More of an answer than this is not read.
_ANSWER = 65536
#: Seconds before the next try after the first, second, third and fourth. The fifth failure is the last.
WAITS = (60, 300, 1800, 7200)
EVERY = 30
#: Confirmed sends per company and hour: a taken-over account must not turn Meridian into a spam machine.
PER_HOUR = 60
_TEXT = Charset("utf-8")
_TEXT.body_encoding = QP  # readable as it is for plain English; base64 looks like something hidden

_HALFWAY = "The sending stopped halfway, so it may or may not have arrived."
_CHANGED = "The words have changed. Look at them again."
_LATE = "An earlier try may have made the task, so look there first."
_UNNAMED = "Reminder: a board commitment"

# It writes the address of every request at INFO, and the webhook's may hold a token.
logging.getLogger("httpx").setLevel(logging.WARNING)


class DeliveryError(Exception):
    """Base for this module's errors."""


class DeliveryNotFound(DeliveryError):
    """No delivery with this id that the caller may see."""


class DeliveryLockedError(DeliveryError):
    """The state of the channel, the work or the delivery does not allow it."""


class StaleDeliveryError(DeliveryError):
    """What was confirmed is no longer what would be sent."""


@dataclass(frozen=True)
class Delivery:
    id: str
    commitment_id: str
    kind: str
    status: str
    recipient: str
    confirmed_by: str
    confirmed_at: datetime
    attempts: int
    last_error: str | None
    external_id: str | None
    external_url: str | None
    finished_at: datetime | None


@dataclass(frozen=True)
class Words:
    recipient: str
    subject: str
    body: str


class _Outcome(NamedTuple):
    #: `delivered`, `failed`, `unclear`, or `retry`.
    status: str
    error: str | None = None
    external_id: str | None = None
    external_url: str | None = None


# --- Channels --------------------------------------------------------------


def _mail_on() -> bool:
    return bool(api_settings().smtp_host and api_settings().smtp_from)


def _webhook_set() -> bool:
    s = api_settings()
    return bool(s.task_webhook_url and s.task_webhook_secret and s.task_webhook_workspace)


def _on(kind: str, workspace_id: str) -> bool:
    if kind == "reminder":
        return _mail_on()
    # One webhook per installation, so it belongs to one company.
    return _webhook_set() and api_settings().task_webhook_workspace.strip().lower() == str(workspace_id).lower()


def channels(workspace_id: str) -> dict:
    task = _on("task", workspace_id)
    return {"reminder": _mail_on(), "task": task, "task_name": api_settings().task_webhook_name if task else None}


# --- The words -------------------------------------------------------------


def _one_line(text: str) -> str:
    return " ".join(text.split())


def _day(value: date) -> str:
    return f"{value.day} {value:%B %Y}"


def _words(conn, commitment_id, kind: str, clearance: int, workspace_id: str) -> Words:
    """What would be sent now. Locks the commitment, so it cannot close before a confirmation is stored."""
    row = conn.execute(
        """
        SELECT c.title, c.detail, c.status, c.due_date, c.decision_id, d.title AS decision,
               greatest(c.sensitivity, d.sensitivity) AS sensitivity,
               b.full_name AS owner, b.active, b.contact_email, w.reminder_days,
               (now() AT TIME ZONE coalesce(w.time_zone, 'UTC'))::date AS today
          FROM commitment c
          JOIN decision d ON d.id = c.decision_id
          JOIN board_member b ON b.id = c.owner_board_member_id
          JOIN workspace w ON w.id = c.workspace_id
         WHERE c.id = %s AND c.sensitivity <= %s AND d.sensitivity <= %s
           FOR SHARE OF c
        """,
        (commitment_id, clearance, clearance),
    ).fetchone()
    if row is None:
        raise commitments.CommitmentNotFound(str(commitment_id))
    if not _on(kind, workspace_id):
        raise DeliveryLockedError("Sending is not set up for this.")
    if row["status"] not in ("open", "in_progress", "blocked"):
        raise DeliveryLockedError("This work is closed.")

    site = api_settings().site_url.rstrip("/")
    restricted = row["sensitivity"] > 0
    link = f"{site}/commitments" if restricted else f"{site}/decisions/{row['decision_id']}"
    link += f"?company={workspace_id}"  # or a reader who signs in on a new device is asked for this id
    link = link if site else ""
    due = row["due_date"]

    if kind == "task":
        if restricted:
            raise DeliveryLockedError("This work is restricted, so it cannot be sent to another system.")
        head = [
            f"Decision: {_one_line(row['decision'])}",
            f"Owner: {_one_line(row['owner'])}",
            f"Due: {due.isoformat() if due else 'none'}",
        ] + ([f"Link: {link}"] if link else [])
        return Words(
            api_settings().task_webhook_name, _one_line(row["title"]),
            "\n".join(head) + "\n\n" + (row["detail"] or ""),
        )

    if not row["active"]:
        raise DeliveryLockedError("The owner has left the board. Give the work to somebody else first.")
    address = (row["contact_email"] or "").strip()
    if not is_one_address(address):
        raise DeliveryLockedError("The owner has no usable contact e-mail.")
    if restricted:
        subject = _UNNAMED
        what = (f"One of your board commitments is due on {_day(due)}." if due
                else "One of your board commitments needs your attention.")
        text = f"Hello,\n\n{what}\n"
    else:
        days = (due - row["today"]).days if due else None
        why = ("it is overdue" if days is not None and days < 0
               else "it is blocked" if row["status"] == "blocked"
               else "it is due soon" if days is not None and days <= row["reminder_days"]
               else "somebody asked for a reminder")
        # "=?" starts an encoded word, which a mail program would show as other words than these.
        subject = f"Reminder: {_one_line(row['title']).replace('=?', '= ?')}"
        text = (
            f"Hello {_one_line(row['owner'])},\n\nThis is a reminder about a commitment you own.\n\n"
            f"Commitment: {_one_line(row['title'])}\nDecision: {_one_line(row['decision'])}\n"
            f"Due: {_day(due) if due else 'no date'}\nWhy this is sent: {why}.\n"
        )
    return Words(address, subject, text + (f"\nOpen Meridian: {link}\n" if link else ""))


def preview(commitment_id: str, kind: str, *, clearance: int, workspace_id: str) -> Words:
    """The exact words, stored nowhere."""
    with store.pg(workspace_id) as conn:
        return _words(conn, uuid.UUID(str(commitment_id)), kind, clearance, workspace_id)


# --- What a person does ----------------------------------------------------


def _read(conn, delivery_id) -> Delivery:
    row = conn.execute(
        """
        SELECT d.id, d.commitment_id, d.kind, d.status, d.recipient, p.name AS confirmed_by, d.confirmed_at,
               d.attempts, d.last_error, d.external_id, d.external_url, d.finished_at
          FROM delivery d JOIN principal p ON p.id = d.confirmed_by
         WHERE d.id = %s
        """,
        (delivery_id,),
    ).fetchone()
    return Delivery(**row | {"id": str(row["id"]), "commitment_id": str(row["commitment_id"])})


def _audit(conn, row: dict, action: str, status: str, actor, workspace_id: str) -> None:
    # On the commitment; never the address or the words.
    audit.record_audit_event(
        conn, aggregate_type="commitment", aggregate_id=row["commitment_id"], action=action,
        actor_principal_id=actor, workspace_id=workspace_id,
        payload={"delivery_id": str(row["id"]), "kind": row["kind"], "delivery": status},
    )


def confirm(
    commitment_id: str, kind: str, words: Words, *, clearance: int, workspace_id: str, actor_principal_id: str
) -> Delivery:
    """Queues what the person saw, if it is still what would be sent."""
    c_uuid = uuid.UUID(str(commitment_id))
    with store.pg(workspace_id) as conn:
        if words != _words(conn, c_uuid, kind, clearance, workspace_id):
            raise StaleDeliveryError(_CHANGED)
        # One at a time for a company, or several at once would all count 59.
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 41))", (workspace_id,))
        lately = conn.execute(
            "SELECT count(*) AS n FROM delivery WHERE confirmed_at > now() - interval '1 hour'"
        ).fetchone()["n"]
        if lately >= PER_HOUR:
            raise DeliveryLockedError("Your company has sent a lot in the last hour. Try again later.")
        try:
            row = conn.execute(
                "INSERT INTO delivery (workspace_id, commitment_id, kind, recipient, subject, body, confirmed_by)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id, commitment_id, kind",
                (workspace_id, c_uuid, kind, words.recipient, words.subject, words.body, actor_principal_id),
            ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise DeliveryLockedError(
                "This task was already sent, or is on its way." if kind == "task"
                else "A reminder is already on its way."
            ) from exc
        _audit(conn, row, "published", "waiting", actor_principal_id, workspace_id)
        return _read(conn, row["id"])


def _why_not(conn, row: dict, workspace_id: str) -> str | None:
    """Why a confirmed delivery may no longer go out, asked again at the time of sending."""
    if not _on(row["kind"], workspace_id):
        return "Sending is not set up for this any more."
    now = conn.execute(
        """
        SELECT c.status, b.active, b.contact_email, m.role,
               greatest(c.sensitivity, d.sensitivity) AS sensitivity
          FROM commitment c
          JOIN decision d ON d.id = c.decision_id
          JOIN board_member b ON b.id = c.owner_board_member_id
     LEFT JOIN membership m ON m.principal_id = %s AND m.workspace_id = c.workspace_id AND m.active
         WHERE c.id = %s
        """,
        (row["confirmed_by"], row["commitment_id"]),
    ).fetchone()
    if now["status"] not in ("open", "in_progress", "blocked"):
        return "The work was closed before this was sent."
    # By the role, as everywhere: the stored `membership.clearance` is never read (`callosum.identity`).
    if now["role"] not in EDITOR_ROLES or ROLE_TO_CLEARANCE[now["role"]] < now["sensitivity"]:
        return "The person who confirmed this may no longer send it."
    if row["kind"] == "reminder":
        if not now["active"]:
            return "The owner has left the board."
        if (now["contact_email"] or "").strip() != row["recipient"]:
            return "The owner or their e-mail address changed."
    if now["sensitivity"] > 0 and (row["kind"] == "task" or row["subject"] != _UNNAMED):
        return "The work was restricted after this was confirmed."
    return None


def _mine(conn, delivery_id, clearance: int) -> dict:
    row = conn.execute(
        "SELECT d.* FROM delivery d JOIN commitment c ON c.id = d.commitment_id"
        " WHERE d.id = %s AND c.sensitivity <= %s FOR UPDATE OF d",
        (uuid.UUID(str(delivery_id)), clearance),
    ).fetchone()
    if row is None:
        raise DeliveryNotFound(str(delivery_id))
    return row


def retry(delivery_id: str, *, clearance: int, workspace_id: str, actor_principal_id: str) -> Delivery:
    """A person says send again. A refused one starts afresh; an unclear one keeps counting and gets one more try."""
    with store.pg(workspace_id) as conn:
        row = _mine(conn, delivery_id, clearance)
        if row["status"] not in ("failed", "unclear"):
            raise DeliveryLockedError("Only a failed or unclear sending can be sent again.")
        if why := _why_not(conn, row, workspace_id):
            raise DeliveryLockedError(why)
        # One that never arrived is sent with words that are still true, or not at all. An unclear one may have
        # arrived, and keeps its words with its key.
        if row["status"] == "failed" and _words(conn, row["commitment_id"], row["kind"], clearance, workspace_id) != Words(
            row["recipient"], row["subject"], row["body"]
        ):
            raise DeliveryLockedError("The work has changed since, and so would the words. Send a new one, to read them first.")
        try:
            conn.execute(
                "UPDATE delivery SET status = 'waiting', next_try_at = now(), last_error = NULL, finished_at = NULL,"
                " attempts = CASE WHEN status = 'failed' THEN 0 ELSE attempts END WHERE id = %s",
                (row["id"],),
            )
        except psycopg.errors.UniqueViolation as exc:
            raise DeliveryLockedError("Another sending of this is already there.") from exc
        _audit(conn, row, "status_changed", "waiting", actor_principal_id, workspace_id)
        return _read(conn, row["id"])


def cancel(delivery_id: str, *, clearance: int, workspace_id: str, actor_principal_id: str) -> Delivery:
    """Calls off what waits. An unclear task is settled this way too, by somebody who looked and did not find it."""
    with store.pg(workspace_id) as conn:
        row = _mine(conn, delivery_id, clearance)
        if row["status"] == "unclear" and row["kind"] == "task":
            _close(conn, row, workspace_id, "cancelled", "Somebody looked, and it was not there.", actor=actor_principal_id)
            return _read(conn, row["id"])
        if row["status"] != "waiting":
            raise DeliveryLockedError("Only a waiting sending can be cancelled.")
        _close(conn, row, workspace_id, "cancelled", actor=actor_principal_id)
        return _read(conn, row["id"])


# --- Sending ---------------------------------------------------------------


def _close(conn, row, workspace_id, status, error=None, *, external_id=None, external_url=None, wait=0, actor=None):
    # A task that was tried before may be there although no answer came. As `unclear` it keeps its key, and no
    # second one can be made beside it, until a person settles it (`cancel`).
    if row["kind"] == "task" and row["status"] != "unclear" and (status == "cancelled" and row["attempts"] > 0 or status == "failed" and row["attempts"] > 1):
        status, error = "unclear", f"{error} {_LATE}" if error else _LATE
    conn.execute(
        """
        UPDATE delivery
           SET status = %(status)s, held_until = NULL, last_error = %(error)s,
               external_id = %(id)s, external_url = %(url)s,
               next_try_at = now() + make_interval(secs => %(wait)s),
               finished_at = CASE WHEN %(status)s <> 'waiting' THEN now() END
         WHERE id = %(row)s
        """,
        {"status": status, "error": error, "id": external_id, "url": external_url, "wait": wait, "row": row["id"]},
    )
    if status != "waiting":
        _audit(conn, row, "status_changed", status, actor, workspace_id)


def _claim(delivery_id, workspace_id: str) -> dict | None:
    """Takes one due delivery for this process, or settles it without sending. None: nothing to send."""
    with store.pg(workspace_id) as conn:
        row = conn.execute(
            """
            SELECT * FROM delivery
             WHERE id = %s AND (status = 'waiting' AND next_try_at <= now()
                                OR status = 'sending' AND held_until < now())
               FOR UPDATE SKIP LOCKED
            """,
            (delivery_id,),
        ).fetchone()
        if row is None:
            return None
        why = _why_not(conn, row, workspace_id)
        # A lapsed lease may already have arrived, so it is never called cancelled.
        if row["status"] == "sending" and (row["kind"] == "reminder" or why or row["attempts"] > len(WAITS)):
            _close(conn, row, workspace_id, "unclear", _HALFWAY)
            return None
        if why:
            _close(conn, row, workspace_id, "cancelled", why)
            return None
        return conn.execute(
            "UPDATE delivery SET status = 'sending', held_until = now() + interval '2 minutes',"
            " attempts = attempts + 1 WHERE id = %s RETURNING *",
            (row["id"],),
        ).fetchone()


def _post(row: dict) -> _Outcome:
    """The task, from the confirmed words only, so every try carries the same thing under the same key."""
    head, _, detail = row["body"].partition("\n\n")
    said = dict(line.split(": ", 1) for line in head.split("\n"))
    payload = json.dumps({
        "id": str(row["commitment_id"]), "title": row["subject"], "detail": detail,
        "due_date": None if said["Due"] == "none" else said["Due"],
        "owner": said["Owner"], "decision": said["Decision"], "link": said.get("Link"),
    }).encode()
    signature = hmac.new(api_settings().task_webhook_secret.encode(), payload, hashlib.sha256).hexdigest()
    try:
        with httpx.stream(
            "POST", api_settings().task_webhook_url, content=payload, timeout=TIMEOUT, follow_redirects=False,
            headers={"Content-Type": "application/json", "Idempotency-Key": str(row["id"]),
                     "X-Meridian-Signature": f"sha256={signature}"},
        ) as answer:
            code, said_back = answer.status_code, b""
            for piece in answer.iter_bytes():
                said_back += piece
                if len(said_back) > _ANSWER:
                    break
    except Exception as exc:  # whatever went wrong, the key makes another try safe
        logging.getLogger(__name__).warning("task webhook: %s", type(exc).__name__)
        return _Outcome("retry", "The other system could not be reached in time.")
    if code == 429 or code >= 500:
        return _Outcome("retry", f"The other system answered with error {code}.")
    if not 200 <= code < 300:
        return _Outcome("failed", f"The other system refused it ({code}).")
    try:
        got = json.loads(said_back)
        given = got["id"]
    except (ValueError, KeyError, TypeError):
        given = None
    given = str(given) if type(given) in (str, int) else ""
    if not given.strip() or len(given) > 200 or not given.isprintable():
        # It took it, so asking again could make a second one: a system that gives no number may not know the key.
        return _Outcome("unclear", "The other system took it, but did not say which task it made.")
    url = got.get("url")
    safe = isinstance(url, str) and url.startswith("https://") and len(url) <= 2000 and url.isprintable()
    return _Outcome("delivered", external_id=given, external_url=url if safe else None)


def _message(row: dict, sender: str) -> MIMEText:
    """Not `EmailMessage`: it folds a long subject in two scripts so that words arrive with a space too many."""
    name, address = parseaddr(sender)
    local, _, domain = row["recipient"].rpartition("@")
    message = MIMEText(row["body"], "plain", _TEXT)
    message["Date"] = formatdate(localtime=True)
    message["From"] = formataddr((name, address))
    local.encode("ascii")  # letters with accents before the @ need a server and a reader that few have
    message["To"] = f"{local}@{domain.encode('idna').decode()}"
    message["Subject"] = Header(row["subject"], None if row["subject"].isascii() else "utf-8")
    message["Message-ID"] = f"<{row['id']}@{address.rpartition('@')[2] or 'meridian'}>"
    return message


def _mail(row: dict) -> _Outcome:
    s = api_settings()
    log = logging.getLogger(__name__)
    handing_over = False
    smtp = None
    try:
        message = _message(row, s.smtp_from)
        if s.smtp_port == 465:  # TLS from the first byte, by convention
            smtp = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=TIMEOUT, context=ssl.create_default_context())
        else:
            smtp = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=TIMEOUT)
        if s.smtp_starttls and s.smtp_port != 465:
            smtp.starttls(context=ssl.create_default_context())
        if s.smtp_username:
            smtp.login(s.smtp_username, s.smtp_password)
        handing_over = True
        smtp.send_message(message, to_addrs=[message["To"]])
        return _Outcome("delivered")
    except smtplib.SMTPRecipientsRefused as exc:
        if exc.recipients and all(code < 500 for code, _ in exc.recipients.values()):
            return _Outcome("retry", "The mail server asked to try again later.")
        return _Outcome("failed", "The mail server refused the address.")
    except UnicodeError:
        return _Outcome("failed", "Meridian cannot send to an address with these letters.")
    except smtplib.SMTPNotSupportedError:
        log.error("smtp: the mail server does not offer what our settings ask for")
        return _Outcome("failed", "The mail server cannot do what sending needs. Whoever runs Meridian must look at it.")
    except smtplib.SMTPAuthenticationError as exc:
        # Ours to put right, so it is tried again meanwhile. The server's words stay out: they may hold the name.
        log.error("smtp: the mail server refused our user name and password (%s)", exc.smtp_code)
        return _Outcome("retry", "Meridian could not sign in to the mail server. Whoever runs it must look at it.")
    except smtplib.SMTPResponseException as exc:  # it said no, so it did not take the message
        log.warning("smtp: refused with %s", exc.smtp_code)
        if exc.smtp_code >= 500:  # for good: the same message would be refused again
            return _Outcome("failed", f"The mail server refused the message ({exc.smtp_code}).")
        return _Outcome("retry", "The mail server asked to try again later.")
    except Exception as exc:
        log.warning("smtp: %s", type(exc).__name__)
        if handing_over:
            return _Outcome("unclear", "The mail server went quiet, so it may or may not have arrived.")
        return _Outcome("retry", "The mail server could not be reached.")
    finally:
        # Not `with`: a bad answer to QUIT would raise after the message was accepted.
        if smtp is not None:
            with suppress(Exception):
                smtp.quit()
            smtp.close()


def _finish(claimed: dict, workspace_id: str, outcome: _Outcome) -> None:
    status, wait = outcome.status, 0
    if status == "retry":
        if claimed["attempts"] > len(WAITS):
            status = "failed"
        else:
            status, wait = "waiting", WAITS[claimed["attempts"] - 1]
    with store.pg(workspace_id) as conn:
        task_done = status == "delivered" and claimed["kind"] == "task"
        if task_done:
            work = conn.execute(
                "SELECT version FROM commitment WHERE id = %s FOR UPDATE", (claimed["commitment_id"],)
            ).fetchone()
        # Only if still ours. A late success also corrects the `unclear` another process wrote meanwhile.
        row = conn.execute(
            "SELECT * FROM delivery WHERE id = %s AND attempts = %s AND status = ANY(%s) FOR UPDATE",
            (claimed["id"], claimed["attempts"], ["sending", "unclear"] if status == "delivered" else ["sending"]),
        ).fetchone()
        if row is None:
            return
        _close(conn, row, workspace_id, status, outcome.error, external_id=outcome.external_id,
               external_url=outcome.external_url, wait=wait)
        if task_done:
            commitments.record_delivery_attempt(
                str(claimed["commitment_id"]), commitments.DELIVERED, expected_version=work["version"],
                workspace_id=workspace_id, external_system=claimed["recipient"],
                external_task_id=outcome.external_id, conn=conn,
            )


def _in_time(row: dict) -> _Outcome:
    """Sends, and stops waiting after `AT_MOST` seconds."""
    got: list[_Outcome] = []
    work = threading.Thread(target=lambda: got.append(_post(row) if row["kind"] == "task" else _mail(row)), daemon=True)
    work.start()
    work.join(AT_MOST)
    if got:
        return got[0]
    if row["kind"] == "task":
        return _Outcome("retry", "The other system took too long.")
    return _Outcome("unclear", "The mail server took too long, so it may or may not have arrived.")


def send(delivery_id, workspace_id: str) -> None:
    """Sends one delivery if it is due and nobody else has it."""
    row = _claim(delivery_id, str(workspace_id))
    if row is not None:
        _finish(row, str(workspace_id), _in_time(row))


def run_due() -> None:
    """Every company's due deliveries, one from each in turn, so one with many does not hold up the rest."""
    # shortcut: one at a time, so a slow server delays the others by up to a minute each; send in parallel
    # when a minute's due deliveries no longer fit in a minute.
    # Across workspaces only to find ids; each is then handled under its own (see `notes.resume_notes`).
    with psycopg.connect(settings().postgres_dsn) as admin:
        due = admin.execute(
            """
            SELECT id, workspace_id FROM (
                SELECT id, workspace_id, next_try_at,
                       row_number() OVER (PARTITION BY workspace_id ORDER BY next_try_at) AS turn
                  FROM delivery
                 WHERE status = 'waiting' AND next_try_at <= now() OR status = 'sending' AND held_until < now()
            ) due ORDER BY turn, next_try_at LIMIT 100
            """
        ).fetchall()
    for delivery_id, workspace_id in due:
        try:
            send(delivery_id, str(workspace_id))
        except Exception:
            logging.getLogger(__name__).exception("could not send delivery %s", delivery_id)


def _work() -> None:
    while True:
        try:
            run_due()
        except Exception:
            logging.getLogger(__name__).exception("could not look for due deliveries")
        time.sleep(EVERY)


def start_worker() -> None:
    """Looks every 30 s for what is due. With both channels off too: what still waits is then cancelled, and says so."""
    threading.Thread(target=_work, daemon=True).start()
