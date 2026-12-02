# 39. The server sorts the audit log

## Status

Accepted.

## Context

The audit log is read in pages. Sorting a page in the browser by object, action
or actor answered a question nobody asks: which of these 25 rows comes first.
The rows a reader wanted were usually on a page they hadn't loaded.

The log only grows, so a page offset shifts under a reader as new entries
arrive, and costs more the further in it reaches.

## Decision

- **`GET /audit-log` takes `sort`**, one of `object_id`, `action` or `actor`.
  Without it the log stays in time order. `order` is the direction of whichever
  sort applies.
- **`cursor` is the id of the last entry of the page in hand.** The next page
  starts after that entry in the order asked for, with the id breaking ties, so
  no row repeats and none is skipped. The client doesn't have to know which
  value the sort reads. `after` and `before` keep their meaning.
- **`actor` sorts by the label a person reads**: `admin`, `token:<id>`,
  `consumer-token:<id>` or `none`.
- **Each column sort has an index**, the actor one over the same expression the
  query orders by. They're created after the migrations, because the columns
  they cover don't all exist in an older database until then.
- **The MCP `audit_log` tool takes the same `sort` and `cursor`.**

Rejected: page offsets. New entries move every later page while it's being read.

Rejected: an opaque cursor that encodes the sort value. It needs a format to
version and validate, to save one lookup by primary key.

Rejected: sorting by caller or IP. Nothing asked for it, and each sort costs an
index on every write.

## Consequences

- A cursor naming no entry is refused with a 400 when a sort is set, since there
  is no value to start from.
- Writes maintain two more indexes.
- Text is compared byte by byte, so upper case sorts before lower case.
