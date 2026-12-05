# Everyday records, real model, trial 2 (2026-12-05)

Same script and model as trial 1, after the text changes in commit 2f578a4. Raw output, unedited.

Result: 7 passed, 6 failed. What went wrong:
1. The model searched the calendar with a date range as the text query; search was plain substring
   match, so it found nothing and reported an empty week.
2. "AI agents newsletter" and "deals newsletter" matched no thread: search needed the whole phrase.
3. It described the plan in its reply instead of calling `preview_apply`, so no Apply card appeared.
4. `preview_discard` of one entry turned preview off and left the other entry planned.
Fixed in the next commit: word-by-word search ranked by matches, a hint when nothing matches, a
reminder in every planned result to call `preview_apply`, and discarding part of a plan keeps
preview on while anything is still planned.
