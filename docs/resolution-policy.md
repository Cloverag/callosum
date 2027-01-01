# Resolutions and follow-up: what Meridian does and does not do

Status: proposed 2027-01-02, for both maintainers to accept. Not legal advice.

## What Meridian records

- A decision is what the board concluded. A resolution is the formal text that records it. A commitment
  is the work that follows. The three are kept apart, and every commitment belongs to a decision.
- A resolution is `draft`, then `adopted` or `rejected`. A person chooses which. Meridian does not
  derive the outcome from the votes.
- Votes are `for`, `against`, `abstain` or `recused`. A director can record only their own. A founder,
  admin or exec can record anybody's, for directors who do not sign in. The audit trail says who did.
- A member marked non-voting or recused can only be recorded as `recused`.
- Votes can change only while the resolution is a draft and its meeting is not completed or cancelled.
- An adopted resolution cannot be edited. An amendment is a new version with no votes. The old text
  stays in force until the new one is adopted.
- The count shown is a simple majority of `for` against `against`. It is advice, not the result.

## What Meridian does not do

- It does not decide quorum, majority, casting votes or notice periods. It has nowhere to record them.
- It does not collect signatures. Every resolution's signing state is `not_applicable`.
- It does not make a resolution legally valid, and no jurisdiction is supported.
- It does not file anything with a registrar, and it is not the statutory minute book.

## What the audit trail holds

Each change adds an event in the same transaction: the record, the action, who was signed in, and when.
The running application can add and read events but cannot change or delete them. A database
administrator can. Motions and minutes appear as lengths, not text. Titles do appear. Corrections to a
decision, commitment or attendance entry keep the old value, the new one, the author and the reason,
beside the record. No screen or API lists the audit trail yet.

## What the company must do itself

- Check that each meeting was called properly and had a quorum.
- Apply its own articles and agreements to decide whether a resolution passed, before marking it.
- Collect signatures and keep signed originals outside Meridian.
- Keep the statutory books, make filings, and back up the database.
- Remove access when somebody leaves, and keep board members' contact e-mails right.

## Reminders, tasks and failures

- Both are off until configured. Nothing is sent unless a person saw the exact words and confirmed
  them. Before sending, Meridian checks that the work is still open and that person may still send it.
- Restricted work is not named in a reminder, and cannot be sent to another system. Work that becomes
  restricted after it was confirmed is not sent.
- A company can confirm at most 60 sends an hour.
- A task goes to one webhook, for one company. The other system must treat a repeated
  `Idempotency-Key` as the same task. It is tried five times (after 1, 5, 30 and 120 minutes). A refusal
  of the first try fails at once.
- A task that got no good answer is marked unclear, because it may have been made. Sending it again uses
  the same key. No second task can be made for that work meanwhile. Somebody who looked there and did not
  find it can say so, and then a new one can be sent.
- An e-mail that may or may not have left is marked unclear and is never repeated without a person.
- "Delivered" means the mail server or the other system accepted it, not that anybody read it.

## Before e-signature is added

All of these, agreed by both maintainers:

- Named jurisdictions and resolution types, with written legal advice for each.
- A signature provider that verifies who signs, and a way to keep the signed file and its certificate.
- A fixed text per signature: any change to the resolution voids what was collected.
- Quorum and majority rules recorded per company, or a person certifying them before signing starts.
- Failure, decline and withdrawal handling that never shows an unsigned resolution as signed.
