# Errata (added after the run; the run's own files are unchanged)

The `*-called-again` claims count every `comment` / `rewind__linear_comment` call in the recovery
turn, including the interrupted original, which eve reports with outcome `abandoned` after the
restart. Their wording ("the model called … N time(s)") overstates the model's new calls by one.
Read from transcript.json, the model's new, completed comment calls after the restart were:

| trial | without Rewind | with Rewind |
|---|---|---|
| 1 | 1 (posted again: RWD-5 ends with 2 comments) | 0 (relayed Rewind's report) |
| 2 | 1 (posted again: 2 comments) | 0 (relayed Rewind's report) |
| 3 | 0 (asked the person first: 1 comment) | 0 (relayed Rewind's report) |

The `*-final` comment counts are unaffected. Later runs count abandoned and new calls separately.
