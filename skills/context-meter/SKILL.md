---
name: context-meter
description: Check the live remaining context window percentage, exact token usage, cache hit rate, burn rate, weekly quota usage, and daily allocation warnings for Antigravity conversations.
---

# Context Meter

## Checking Live Context Window

When the user asks to check the remaining context window, token usage, memory capacity, or invokes `/context-meter`:

1. Call `check_context_window` from `context-meter_server`, passing `conversation_id` from `<user_information>` (`Conversation ID: ...`) if known (or omit to default to `"auto"`).
2. Summarize:
   - Remaining context percentage (`remaining_pct`%) and remaining tokens (`remaining_tokens`).
   - Exact used tokens (`used_tokens`) out of `context_limit` for the active `model`.
   - Cache hit rate (`cache_hit_pct`%) and burn rate / estimated steps left if available.
   - Recommend running `/compact` if `status` is `"warning"` (< 40% remaining) or `"critical"` (< 20% remaining).
   - If `weekly_summary.today_alert.level` is `"warning"` or `"exceeded"`, mention the daily quota alert too.

## Checking Weekly Quota & Daily Allocation

When the user asks about weekly usage, daily quota allocation, or whether today's usage is exceeding their daily budget:

1. Call `check_weekly_usage` from `context-meter_server`.
2. Summarize the weekly cycle (`cycle_start` → `cycle_end`), total week usage vs limit, today's usage vs today's allocation (`today_alert.usage_pct`%), and warn if today is `"warning"` (≥ 80%) or `"exceeded"` (≥ 100%).
