---
tscope: minor
---

Add a repository-scoped Copilot app canvas for running usage in the current session and recent tscope usage on the session host.
Match the HTML report's dashboard style with summary cards, token charts, and a light and dark palette.
Search and filter recent sessions by repository, and sort them by date, token count, or AI credits.
Select a bar in the recent-session timeline to jump to its session card.
Round displayed credit totals and per-model credits in recent session cards to the nearest tenth, expand cards to see model and cache usage, and hover over token bars for exact counts.
Distinguish missing counts and partial credit subtotals from reported zeroes, and report history read failures separately from empty history.
Preserve per-model token completeness so a missing count for one model does not hide valid counts for another.
Track credit availability and partial subtotals per model in recent session details.
Publish a standalone Copilot app canvas at https://github.com/robpitcher/tscope/tree/main/canvas/tscope that users can install with **Customize → Add from URL** without cloning or building tscope.
