---
name: context-meter
description: Check the live remaining context window percentage, exact token usage, cache hit rate, and burn rate for the current or recent Antigravity conversations.
---

# Context Meter

When the user asks to check the remaining context window, token usage, memory capacity, or invokes `/context-meter`:

1. Call the `check_context_window` tool from `context-meter_server`.
   - Pass `conversation_id` using the current conversation ID from `<user_information>` (`Conversation ID: ...`) if available, or omit it to default to `"auto"` (most recently updated conversation).
2. Briefly summarize the returned metrics for the user in their language:
   - Remaining context percentage (`remaining_pct`%) and remaining tokens (`remaining_tokens`).
   - Exact used tokens (`used_tokens`) out of `context_limit` for the active `model`.
   - Cache hit rate (`cache_hit_pct`%) and burn rate / estimated steps left if available.
   - Recommend running `/compact` if `status` is `"warning"` (< 40% remaining) or `"critical"` (< 20% remaining).
