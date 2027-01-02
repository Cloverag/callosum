# Connecting a task tool

Meridian can send a confirmed commitment to one other system as a task. It does not talk to Linear, Jira or
Asana by itself. Somebody runs a small web address that takes Meridian's request and makes the task there.
The sending side is `_post` in `meridian/delivery.py`; the rules are in `docs/resolution-policy.md`.

## Switch it on

Set these for the API. Leave one of the first three out and the channel is off.

| Variable | What it is |
|---|---|
| `MERIDIAN_TASK_WEBHOOK_URL` | The address Meridian sends to. |
| `MERIDIAN_TASK_WEBHOOK_SECRET` | A long random word that both sides know. |
| `MERIDIAN_TASK_WEBHOOK_WORKSPACE` | The id of the one company that may use it. |
| `MERIDIAN_TASK_WEBHOOK_NAME` | What people read on the button, such as `Linear`. |

## What arrives

`POST` with JSON:

```json
{
  "id": "the commitment's id",
  "title": "Sign the lease",
  "detail": "Free text, may be empty",
  "due_date": "2027-02-01",
  "owner": "Ada Owner",
  "decision": "Open an office",
  "link": "https://your-meridian/decisions/..."
}
```

`due_date` and `link` can be `null`. Every text is plain text: escape it before you put it into HTML.

| Header | What to do with it |
|---|---|
| `X-Meridian-Signature` | `sha256=` and the HMAC-SHA256 of the raw body under the secret, in hex. Work it out yourself and refuse the request if it differs. |
| `Idempotency-Key` | The same for every try of one task. Keep it with the task you made, in a place that survives a restart. Seen before: make nothing and answer with the first task. |

## What to answer

| Your answer | What Meridian does |
|---|---|
| 2xx with `{"id": "T-1", "url": "https://..."}` | Delivered. `url` is optional, and only an `https` address is shown. Without one, people see the number. |
| 2xx without an `id` | Marked unclear at once and not sent again by itself, because a task may have been made. |
| 429, 5xx, or no answer in 10 seconds | Tried again after 1, 5, 30 and 120 minutes, with the same key. |
| Any other answer, a redirect too | Refused. Not tried again by itself. |

An automation tool that only answers `{"status": "ok"}` is the second row: set it to answer with the number of the
task it made.
