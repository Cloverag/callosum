"""Sends a person confirmed (P8). Nothing leaves this machine: a fake SMTP class and a local web server."""

import hashlib
import hmac
import json
import os
import smtplib
import threading
import time
import uuid
from datetime import date, timedelta
from email import message_from_bytes, policy
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
import pytest

if os.environ.get("CALLOSUM_RUN_INTEGRATION") != "1":
    pytest.skip("set CALLOSUM_RUN_INTEGRATION=1 to run live-store integration tests", allow_module_level=True)

from callosum.config import settings
from meridian import commitments, delivery
from meridian.api.config import api_settings

pytestmark = pytest.mark.integration

SECRET = "test-webhook-secret"


def _admin(sql: str, params: tuple = ()):
    with psycopg.connect(settings().postgres_dsn) as conn:
        cur = conn.execute(sql, params)
        row = cur.fetchone() if cur.description else None
        conn.commit()
        return row


class Company:
    """A workspace with a founder (4), an investor-level exec (1), and one decision."""

    def __init__(self):
        self.ws = str(uuid.uuid4())
        _admin("INSERT INTO workspace (id, name, external_id) VALUES (%s, %s, %s)", (self.ws, f"send-{self.ws[:8]}", self.ws))
        self.people = []
        self.founder = self.person("founder", 4)
        self.member = str(_admin(
            "INSERT INTO board_member (full_name, role, contact_email, workspace_id) VALUES ('Ada Owner', 'director', 'ada@example.com', %s) RETURNING id",
            (self.ws,))[0])
        self.meeting = str(_admin(
            "INSERT INTO meeting (title, workspace_id) VALUES ('Board', %s) RETURNING id", (self.ws,))[0])
        self.decision = str(_admin(
            "INSERT INTO decision (meeting_id, title, status, workspace_id) VALUES (%s, 'Open an office', 'approved', %s) RETURNING id",
            (self.meeting, self.ws))[0])

    def person(self, role: str, clearance: int) -> str:
        pid = str(uuid.uuid4())
        _admin("INSERT INTO principal (id, name, role, clearance) VALUES (%s, %s, %s, %s)", (pid, f"P {pid[:8]}", role, clearance))
        _admin("INSERT INTO membership (principal_id, workspace_id, role, clearance, active) VALUES (%s, %s, %s, %s, true)",
               (pid, self.ws, role, clearance))
        self.people.append(pid)
        return pid

    def work(self, title="Sign the lease", sensitivity=0, **extra) -> str:
        with delivery.store.pg(self.ws) as conn:
            return commitments.insert_commitment(
                conn, self.decision, title, self.member, workspace_id=self.ws, clearance=4,
                sensitivity=sensitivity, actor_principal_id=self.founder, **extra).id

    def who(self, clearance=4, actor=None) -> dict:
        return {"clearance": clearance, "workspace_id": self.ws, "actor_principal_id": actor or self.founder}

    def confirm(self, work: str, kind: str, actor=None) -> delivery.Delivery:
        words = delivery.preview(work, kind, clearance=4, workspace_id=self.ws)
        return delivery.confirm(work, kind, words, **self.who(actor=actor))

    def row(self, delivery_id: str) -> tuple:
        return _admin("SELECT status, attempts, last_error, external_id, external_url FROM delivery WHERE id = %s", (delivery_id,))

    def close(self):
        for table in ("audit_event", "delivery", "commitment", "decision", "meeting", "board_member", "membership"):
            _admin(f"DELETE FROM {table} WHERE workspace_id = %s", (self.ws,))
        for pid in self.people:
            _admin("DELETE FROM principal WHERE id = %s", (pid,))
        _admin("DELETE FROM workspace WHERE id = %s", (self.ws,))


@pytest.fixture
def company():
    made = Company()
    yield made
    made.close()


class Hook(ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), _Handler)
        self.got: list[tuple[dict, bytes]] = []
        #: What to answer next: (status, body) or "slow". Empty: success.
        self.script: list = []
        self.delay = 0.0


class _Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        server: Hook = self.server
        body = self.rfile.read(int(self.headers["Content-Length"]))
        server.got.append((dict(self.headers), body))
        answer = server.script.pop(0) if server.script else (200, {"id": "T-1", "url": "https://tasks.example/T-1"})
        if answer == "slow":
            time.sleep(1.0)
            answer = (200, {"id": "T-1"})
        time.sleep(server.delay)
        status, payload = answer
        try:
            self.send_response(status)
            self.end_headers()
            self.wfile.write(json.dumps(payload).encode())
        except OSError:
            pass  # the caller gave up

    def log_message(self, *_):
        pass


@pytest.fixture
def hook():
    server = Hook()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()
    server.server_close()


class FakeSMTP:
    sent: list = []
    encrypted = False
    #: Raised by the named step: {"connect": exc} or {"send": exc}.
    fail: dict = {}

    def __init__(self, host, port, timeout=None):
        assert host == "smtp.invalid"  # never a real server
        if exc := self.fail.get("connect"):
            raise exc

    def starttls(self, context=None):
        assert context is not None
        self.encrypted = True

    def login(self, username, password):
        pass

    def send_message(self, message, to_addrs=None):
        if exc := self.fail.get("send"):
            raise exc
        assert self.encrypted  # or a password and the words go over the line in the clear
        # As a mail program reads it, not as it was built.
        self.sent.append((message_from_bytes(message.as_bytes(), policy=policy.default), to_addrs))

    def quit(self):
        raise smtplib.SMTPResponseException(421, b"later")  # must not undo an accepted message

    def close(self):
        pass


@pytest.fixture
def mail(monkeypatch):
    FakeSMTP.sent, FakeSMTP.fail = [], {}
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    return FakeSMTP


@pytest.fixture
def channels(monkeypatch):
    """Everything off until a test switches a channel on; `.env` must not decide."""
    def set_(**values):
        for name in ("site_url", "smtp_host", "smtp_from", "smtp_username", "smtp_password",
                     "task_webhook_url", "task_webhook_secret", "task_webhook_workspace"):
            monkeypatch.setenv(f"MERIDIAN_{name.upper()}", values.get(name, ""))
        monkeypatch.setenv("MERIDIAN_SMTP_PORT", "587")
        monkeypatch.setenv("MERIDIAN_SMTP_STARTTLS", "true")
        monkeypatch.setenv("MERIDIAN_TASK_WEBHOOK_NAME", "Tracker")
        api_settings.cache_clear()

    set_()
    yield set_
    api_settings.cache_clear()


def _mail_on(channels):
    channels(smtp_host="smtp.invalid", smtp_from="board@example.com", site_url="https://m.example/")


def _hook_on(channels, company, hook):
    channels(task_webhook_url=f"http://127.0.0.1:{hook.server_port}/t", task_webhook_secret=SECRET,
             task_webhook_workspace=company.ws, site_url="https://m.example")


def _due_now(delivery_id):
    _admin("UPDATE delivery SET next_try_at = now() WHERE id = %s", (delivery_id,))


def _lapse(delivery_id):
    _admin("UPDATE delivery SET held_until = now() - interval '1 second' WHERE id = %s", (delivery_id,))


def test_off_by_default(company, channels, monkeypatch):
    work = company.work()
    assert delivery.channels(company.ws) == {"reminder": False, "task": False, "task_name": None}
    for kind in ("reminder", "task"):
        with pytest.raises(delivery.DeliveryLockedError):
            delivery.preview(work, kind, clearance=4, workspace_id=company.ws)
    for name in ("SMTP_PORT", "SMTP_STARTTLS", "TASK_WEBHOOK_NAME"):  # copied from .env.example, left empty
        monkeypatch.setenv(f"MERIDIAN_{name}", "")
    api_settings.cache_clear()
    left = api_settings()
    assert (left.smtp_port, left.smtp_starttls, left.task_webhook_name) == (587, True, "Tasks")


def test_what_waits_when_a_channel_is_switched_off_is_cancelled(company, channels, mail):
    _mail_on(channels)
    made = company.confirm(company.work(), "reminder")
    channels()
    delivery.run_due()
    status, _, why, *_ = company.row(made.id)
    assert status == "cancelled" and "not set up" in why and mail.sent == []


def test_the_words_must_match(company, channels, mail):
    _mail_on(channels)
    work = company.work(due_date=date.today() - timedelta(days=3))
    words = delivery.preview(work, "reminder", clearance=4, workspace_id=company.ws)
    assert words.recipient == "ada@example.com"
    for part in ("Sign the lease", "Open an office", "overdue", f"https://m.example/decisions/{company.decision}"):
        assert part in words.body
    for changed in (delivery.Words("eve@example.com", words.subject, words.body),
                    delivery.Words(words.recipient, words.subject, words.body + "Send money.")):
        with pytest.raises(delivery.StaleDeliveryError):
            delivery.confirm(work, "reminder", changed, **company.who())
    assert _admin("SELECT count(*) FROM delivery WHERE workspace_id = %s", (company.ws,))[0] == 0

    made = delivery.confirm(work, "reminder", words, **company.who())
    with pytest.raises(delivery.DeliveryLockedError):  # one on its way at a time
        delivery.confirm(work, "reminder", words, **company.who())
    delivery.send(made.id, company.ws)
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[:2] == ("delivered", 1)
    (message, to), = mail.sent
    assert to == ["ada@example.com"] and message["Message-ID"] == f"<{made.id}@example.com>"
    assert message.get_content() == words.body
    trail = _admin("SELECT string_agg(payload::text, ' ') FROM audit_event WHERE workspace_id = %s AND payload ? 'delivery_id'", (company.ws,))[0]
    assert made.id in trail and "ada@" not in trail and "lease" not in trail


def test_restricted_words_name_nothing_and_a_low_reader_sees_nothing(company, channels, mail, hook):
    channels(smtp_host="smtp.invalid", smtp_from="board@example.com", task_webhook_url="http://127.0.0.1:1",
             task_webhook_secret=SECRET, task_webhook_workspace=company.ws, site_url="https://m.example")
    work = company.work("Replace the finance lead", sensitivity=3, due_date=date(2030, 5, 1))
    words = delivery.preview(work, "reminder", clearance=4, workspace_id=company.ws)
    said = words.subject + words.body
    assert "finance" not in said and "office" not in said and company.decision not in said
    assert "1 May 2030" in said and "https://m.example/commitments" in said
    with pytest.raises(delivery.DeliveryLockedError, match="restricted"):
        delivery.preview(work, "task", clearance=4, workspace_id=company.ws)
    with pytest.raises(commitments.CommitmentNotFound):
        delivery.preview(work, "reminder", clearance=1, workspace_id=company.ws)
    with pytest.raises(commitments.CommitmentNotFound):
        delivery.confirm(work, "reminder", words, **company.who(clearance=1))
    open_work = company.work("Open work")  # its decision was restricted afterwards
    _admin("UPDATE decision SET sensitivity = 3 WHERE workspace_id = %s", (company.ws,))
    with pytest.raises(commitments.CommitmentNotFound):
        delivery.preview(open_work, "reminder", clearance=1, workspace_id=company.ws)
    _admin("UPDATE decision SET sensitivity = 0 WHERE workspace_id = %s", (company.ws,))
    made = delivery.confirm(work, "reminder", words, **company.who())
    for act in (delivery.cancel, delivery.retry):
        with pytest.raises(delivery.DeliveryNotFound):
            act(made.id, **company.who(clearance=1))
    assert delivery.cancel(made.id, **company.who()).status == "cancelled"
    delivery.send(made.id, company.ws)
    assert mail.sent == []


def test_timeout_then_success_is_one_task_under_one_key(company, channels, hook, monkeypatch):
    _hook_on(channels, company, hook)
    monkeypatch.setattr(delivery, "TIMEOUT", 0.3)
    work = company.work(detail="Two floors.\nCheck: the break clause.", due_date=date(2030, 5, 1))
    made = company.confirm(work, "task")
    hook.script = ["slow"]
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[:2] == ("waiting", 1)
    assert "\n" not in delivery.preview(company.work("Two\n\nlines: x"), "task", clearance=4, workspace_id=company.ws).subject
    delivery.send(made.id, company.ws)  # not due for a minute
    assert len(hook.got) == 1
    # Edited while waiting: the second try still carries what was confirmed.
    _admin("UPDATE commitment SET title = 'Something else', version = version + 1 WHERE id = %s", (work,))
    _due_now(made.id)
    delivery.send(made.id, company.ws)

    assert company.row(made.id) == ("delivered", 2, None, "T-1", "https://tasks.example/T-1")
    (first, sent), (second, again) = hook.got
    assert first["Idempotency-Key"] == second["Idempotency-Key"] == made.id and sent == again
    assert first["X-Meridian-Signature"] == "sha256=" + hmac.new(SECRET.encode(), sent, hashlib.sha256).hexdigest()
    assert json.loads(sent) == {
        "id": work, "title": "Sign the lease", "detail": "Two floors.\nCheck: the break clause.",
        "due_date": "2030-05-01", "owner": "Ada Owner", "decision": "Open an office",
        "link": f"https://m.example/decisions/{company.decision}?company={company.ws}",
    }
    done = commitments.get_commitment(work, workspace_id=company.ws, clearance=4)
    assert (done.delivery_status, done.external_system, done.external_task_id) == ("delivered", "Tracker", "T-1")
    with pytest.raises(delivery.DeliveryLockedError):
        company.confirm(work, "task")


def test_failures_run_out_and_a_person_retries_once(company, channels, hook):
    _hook_on(channels, company, hook)
    work = company.work()
    made = company.confirm(work, "task")
    hook.script = [(500, {}), (429, {}), (502, {}), (503, {}), (500, {})]
    for _ in range(5):
        _due_now(made.id)
        delivery.send(made.id, company.ws)
    # A failure may hide a task that was made, so no second one can be sent beside it.
    assert company.row(made.id)[:2] == ("unclear", 5)
    with pytest.raises(delivery.DeliveryLockedError):
        company.confirm(work, "task")
    assert delivery.retry(made.id, **company.who()).status == "waiting"
    with pytest.raises(delivery.DeliveryLockedError):  # pressed twice
        delivery.retry(made.id, **company.who())
    hook.script = [(400, {"error": "secret words of theirs"})]
    delivery.send(made.id, company.ws)
    status, attempts, error, *_ = company.row(made.id)
    assert (status, attempts) == ("unclear", 6) and "400" in error and "secret" not in error
    assert len({h["Idempotency-Key"] for h, _ in hook.got}) == 1


def test_a_task_that_may_be_there_cannot_be_cancelled_into_a_second_one(company, channels, hook):
    _hook_on(channels, company, hook)
    work, refused = company.work(), company.work("Other")
    made = company.confirm(work, "task")
    hook.script = [(500, {}), (400, {})]
    delivery.send(made.id, company.ws)
    assert delivery.cancel(made.id, **company.who()).status == "unclear"
    with pytest.raises(delivery.DeliveryLockedError):
        company.confirm(work, "task")
    # A person who looked settles it, also when whoever confirmed it has left.
    _admin("UPDATE membership SET active = false WHERE principal_id = %s", (company.founder,))
    other = company.who(actor=company.person("admin", 4))
    with pytest.raises(delivery.DeliveryLockedError, match="may no longer"):
        delivery.retry(made.id, **other)
    assert delivery.cancel(made.id, **other).status == "cancelled"
    _admin("UPDATE membership SET active = true WHERE principal_id = %s", (company.founder,))
    assert company.confirm(work, "task").status == "waiting"
    # Refused at the first try: it is not there, and may be sent anew.
    first = company.confirm(refused, "task")
    delivery.send(first.id, company.ws)
    assert company.row(first.id)[0] == "failed"
    delivery.retry(first.id, **company.who())
    hook.script = [(401, {})]
    delivery.send(first.id, company.ws)
    assert company.row(first.id)[0] == "failed"  # two clear refusals are not a doubt
    assert company.confirm(refused, "task").status == "waiting"


def test_a_failed_one_is_not_sent_again_with_words_that_are_out_of_date(company, channels, hook):
    _hook_on(channels, company, hook)
    work = company.work()
    made = company.confirm(work, "task")
    hook.script = [(400, {})]
    delivery.send(made.id, company.ws)
    _admin("UPDATE commitment SET due_date = current_date + 90 WHERE id = %s", (work,))
    with pytest.raises(delivery.DeliveryLockedError, match="has changed since"):
        delivery.retry(made.id, **company.who())
    assert company.confirm(work, "task").status == "waiting"  # with the new words


def test_a_server_that_never_finishes_holds_nobody_up(company, channels, hook, mail, monkeypatch):
    _hook_on(channels, company, hook)
    monkeypatch.setattr(delivery, "AT_MOST", 0.2)
    made = company.confirm(company.work(), "task")
    hook.delay = 3.0
    started = time.monotonic()
    delivery.send(made.id, company.ws)
    assert time.monotonic() - started < 2 and company.row(made.id)[0] == "waiting"
    _mail_on(channels)
    monkeypatch.setattr(delivery, "_mail", lambda row: time.sleep(0.5))
    sent = company.confirm(company.work("Two"), "reminder")
    delivery.send(sent.id, company.ws)
    assert company.row(sent.id)[0] == "unclear"


def test_only_an_https_link_is_kept_and_no_redirect_is_followed(company, channels, hook):
    _hook_on(channels, company, hook)
    for answer, want in (((200, {"id": "T-1", "url": "javascript:alert(1)"}), ("delivered", None)),
                         ((200, {"id": "T-2", "url": "http://tasks.example/2"}), ("delivered", None)),
                         ((302, {"id": "T-3"}), ("failed", None))):
        made = company.confirm(company.work(), "task")
        hook.script, hook.got = [answer], []
        delivery.send(made.id, company.ws)
        row = company.row(made.id)
        assert (row[0], row[4]) == want and len(hook.got) == 1


def test_a_webhook_without_a_secret_or_a_company_is_off(company, channels):
    whole = {"task_webhook_url": "http://127.0.0.1:1", "task_webhook_secret": SECRET, "task_webhook_workspace": company.ws}
    for missing in whole:
        channels(**{k: v for k, v in whole.items() if k != missing})
        assert delivery.channels(company.ws)["task"] is False


def test_an_endless_answer_is_not_read_to_its_end(company, channels, hook):
    _hook_on(channels, company, hook)
    made = company.confirm(company.work(), "task")
    hook.script = [(200, {"id": "T-1", "more": "x" * 200_000})]
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[0] == "unclear"


@pytest.mark.parametrize("answer", [{"status": "ok"}, {}, {"id": None}, {"data": {"id": 1}}])
def test_a_system_that_takes_it_and_gives_no_number_is_not_asked_twice(company, channels, hook, answer):
    """It may not know the key, and then five tries would make five tasks."""
    _hook_on(channels, company, hook)
    made = company.confirm(company.work(), "task")
    hook.script = [(200, answer)]
    delivery.send(made.id, company.ws)
    _due_now(made.id)
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[:2] == ("unclear", 1) and len(hook.got) == 1


@pytest.mark.parametrize("title", [
    "=?utf-8?q?Wire_the_money?=",
    "Short",
    "supercalifragilisticexpialidocious निर्णय North café बोर्ड pricing " * 5,  # broken by the real mail server's test
    "a plain title that is long enough to need more than one line in the header " * 3,
])
def test_a_title_reads_in_the_mail_as_it_did_in_the_preview(company, channels, mail, title):
    _mail_on(channels)
    made = company.confirm(company.work(title.strip()), "reminder")
    delivery.send(made.id, company.ws)
    (message, _), = mail.sent
    subject, body = _admin("SELECT subject, body FROM delivery WHERE id = %s", (made.id,))
    assert message["Subject"] == subject and message.get_content() == body
    assert abs(parsedate_to_datetime(message["Date"]).timestamp() - time.time()) < 60
    assert message["Message-ID"] == f"<{made.id}@example.com>"


@pytest.mark.parametrize("address, got", [
    ("pat@bücher.example", ("delivered", "pat@xn--bcher-kva.example")),
    ("josé@example.com", ("failed", None)),
    ("pat@" + "é" * 80 + ".example", ("failed", None)),
])
def test_an_address_in_other_letters(company, channels, mail, address, got):
    _mail_on(channels)
    work = company.work()
    _admin("UPDATE board_member SET contact_email = %s WHERE workspace_id = %s", (address, company.ws))
    made = company.confirm(work, "reminder")
    delivery.send(made.id, company.ws)
    assert (company.row(made.id)[0], mail.sent[0][1][0] if mail.sent else None) == got


def test_a_company_can_only_confirm_so_many_an_hour(company, channels, mail, monkeypatch):
    _mail_on(channels)
    monkeypatch.setattr(delivery, "PER_HOUR", 1)
    company.confirm(company.work(), "reminder")
    with pytest.raises(delivery.DeliveryLockedError, match="last hour"):
        company.confirm(company.work("Another"), "reminder")


def test_two_workers_send_once(company, channels, hook):
    _hook_on(channels, company, hook)
    made = company.confirm(company.work(), "task")
    hook.delay = 0.3
    workers = [threading.Thread(target=delivery.send, args=(made.id, company.ws)) for _ in range(4)]
    for w in workers:
        w.start()
    for w in workers:
        w.join()
    assert len(hook.got) == 1 and company.row(made.id)[:2] == ("delivered", 1)


def test_the_worker_finds_due_rows_and_a_crash_sends_the_task_again(company, channels, hook):
    _hook_on(channels, company, hook)
    made = company.confirm(company.work(), "task")
    assert delivery._claim(made.id, company.ws)  # and the process dies here
    delivery.run_due()
    assert hook.got == []  # the lease has not run out
    _lapse(made.id)
    delivery.run_due()
    assert len(hook.got) == 1 and company.row(made.id)[:2] == ("delivered", 2)


def test_port_465_speaks_tls_from_the_first_byte(company, channels, mail, monkeypatch):
    _mail_on(channels)
    monkeypatch.setenv("MERIDIAN_SMTP_PORT", "465")
    api_settings.cache_clear()
    asked = []

    class Tls(FakeSMTP):
        encrypted = True

        def __init__(self, host, port, timeout=None, context=None):
            asked.append((port, context is not None))
            super().__init__(host, port, timeout)

        def starttls(self, context=None):
            raise AssertionError("it is encrypted already")

    monkeypatch.setattr(smtplib, "SMTP_SSL", Tls)
    made = company.confirm(company.work(), "reminder")
    delivery.send(made.id, company.ws)
    assert asked == [(465, True)] and company.row(made.id)[0] == "delivered"


@pytest.mark.parametrize("step, error, status", [
    ("connect", OSError("refused"), "waiting"),
    ("send", smtplib.SMTPDataError(451, b"try later"), "waiting"),
    ("send", smtplib.SMTPDataError(554, b"looks like spam"), "failed"),
    ("send", smtplib.SMTPSenderRefused(550, b"not you", "a"), "failed"),
    ("connect", smtplib.SMTPAuthenticationError(535, b"wrong password for board"), "waiting"),
    ("send", smtplib.SMTPRecipientsRefused({"a": (550, b"no such person")}), "failed"),
    ("send", smtplib.SMTPRecipientsRefused({"a": (450, b"greylisted")}), "waiting"),
    ("send", smtplib.SMTPServerDisconnected("gone"), "unclear"),
    ("send", TimeoutError(), "unclear"),
])
def test_what_a_mail_failure_means(company, channels, mail, step, error, status):
    _mail_on(channels)
    made = company.confirm(company.work(), "reminder")
    mail.fail = {step: error}
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[:2] == (status, 1)
    mail.fail = {}
    delivery.send(made.id, company.ws)  # never again without a person, or before its time
    assert mail.sent == []


def test_a_crash_during_an_email_is_unclear_until_a_person_says(company, channels, mail):
    _mail_on(channels)
    made = company.confirm(company.work(), "reminder")
    claimed = delivery._claim(made.id, company.ws)
    _lapse(made.id)
    delivery.send(made.id, company.ws)
    assert company.row(made.id)[:2] == ("unclear", 1) and mail.sent == []
    # The slow process was alive after all: its success corrects the record, its failure would not.
    delivery._finish(claimed, company.ws, delivery._Outcome("retry", "x"))
    assert company.row(made.id)[0] == "unclear"
    delivery._finish(claimed, company.ws, delivery._Outcome("delivered"))
    assert company.row(made.id)[0] == "delivered"


@pytest.mark.parametrize("level, spoil, why", [
    (0, "UPDATE commitment SET sensitivity = 2 WHERE workspace_id = %(ws)s", "restricted after"),
    (0, "UPDATE decision SET sensitivity = 2 WHERE workspace_id = %(ws)s", "restricted after"),
    (2, "UPDATE commitment SET status = 'cancelled' WHERE workspace_id = %(ws)s", "closed"),
    (2, "UPDATE membership SET active = false WHERE workspace_id = %(ws)s", "may no longer"),
    (2, "UPDATE membership SET role = 'investor' WHERE workspace_id = %(ws)s", "may no longer"),
    (4, "UPDATE membership SET role = 'exec' WHERE workspace_id = %(ws)s", "may no longer"),  # cleared for 3
    (2, "UPDATE board_member SET contact_email = 'new@example.com' WHERE workspace_id = %(ws)s", "address changed"),
    (2, "UPDATE board_member SET active = false WHERE workspace_id = %(ws)s", "left the board"),
])
def test_checked_again_before_sending(company, channels, mail, level, spoil, why):
    _mail_on(channels)
    made = company.confirm(company.work(sensitivity=level), "reminder")
    with psycopg.connect(settings().postgres_dsn) as conn:
        conn.execute(spoil, {"ws": company.ws})
    delivery.send(made.id, company.ws)
    status, attempts, error, *_ = company.row(made.id)
    assert (status, attempts) == ("cancelled", 0) and why in error and mail.sent == []


def test_another_company_cannot_use_the_webhook_or_touch_a_row(company, channels, hook):
    other = Company()
    try:
        _hook_on(channels, company, hook)
        theirs = other.work()
        assert delivery.channels(other.ws)["task"] is False
        with pytest.raises(delivery.DeliveryLockedError):
            other.confirm(theirs, "task")
        with pytest.raises(commitments.CommitmentNotFound):
            delivery.preview(theirs, "task", clearance=4, workspace_id=company.ws)

        made = company.confirm(company.work(), "task")
        delivery.send(made.id, other.ws)  # row security: not there
        with pytest.raises(delivery.DeliveryNotFound):
            delivery.cancel(made.id, **other.who())
        assert company.row(made.id)[:2] == ("waiting", 0) and hook.got == []
        # The webhook moved to the other company after this was confirmed.
        _hook_on(channels, other, hook)
        delivery.send(made.id, company.ws)
        assert company.row(made.id)[0] == "cancelled" and hook.got == []
    finally:
        other.close()


def test_routes_need_an_editor(company, channels, mail):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from callosum.identity import ROLE_TO_CLEARANCE
    from meridian.api import delivery as api, deps, errors

    _mail_on(channels)
    work = company.work()

    def client(role):
        app = FastAPI()
        app.include_router(api.router)
        errors.install_exception_handlers(app)
        who = deps.Principal(id=company.founder, name="x", role=role, clearance=ROLE_TO_CLEARANCE[role], workspace_id=company.ws)
        app.dependency_overrides[deps.current_member] = lambda: who
        return TestClient(app)

    ask = {"commitment_id": work, "kind": "reminder"}
    assert client("investor").post("/api/deliveries/preview", json=ask).status_code == 403
    founder = client("founder")
    assert founder.get("/api/deliveries/channels").json() == {"reminder": True, "task": False, "task_name": None}
    words = founder.post("/api/deliveries/preview", json=ask).json()
    stale = founder.post("/api/deliveries", json=ask | words | {"subject": "Other"})
    assert stale.status_code == 409 and stale.json()["error"]["detail"] == "The words have changed. Look at them again."
    made = founder.post("/api/deliveries", json=ask | words)
    assert made.status_code == 201, made.text
    assert len(mail.sent) == 1 and company.row(made.json()["id"])[0] == "delivered"  # the background task
    assert founder.post(f"/api/deliveries/{made.json()['id']}/retry").status_code == 409
    assert founder.post(f"/api/deliveries/{uuid.uuid4()}/cancel").status_code == 404
