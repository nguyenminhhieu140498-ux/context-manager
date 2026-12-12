#!/usr/bin/env python3
"""Context Meter MCP Server (zero external dependencies, Python 3 stdlib only).

Reads Antigravity conversation transcripts from:
  <ANTIGRAVITY_APP_DATA_DIR>/brain/<conversation-id>/.system_generated/logs/transcript.jsonl
and exposes live context window metrics + an MCP App UI resource.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Any


APP_URI = "ui://context-meter/app.html"
SERVER_NAME = "context-meter"
SERVER_VERSION = "1.0.0"
PROTOCOL_VERSION = "2024-11-05"
MAX_RECENT_CONVERSATIONS = 20

PLUGIN_ROOT = Path(__file__).resolve().parent.parent
UI_HTML_PATH = PLUGIN_ROOT / "ui" / "dist" / "app.html"


def get_app_data_dir() -> Path:
    env_dir = os.environ.get("ANTIGRAVITY_APP_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    return Path.home() / ".gemini" / "antigravity"


def load_limits_file(data_dir: Path) -> dict[str, int]:
    limits_path = data_dir / "limits.json"
    if not limits_path.is_file():
        return {}
    try:
        raw = json.loads(limits_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return {str(k): int(v) for k, v in raw.items() if isinstance(v, (int, float)) and v > 0}
    except Exception as exc:
        print(f"[context-meter] Failed to load limits.json: {exc}", file=sys.stderr)
    return {}


def save_limits_file(data_dir: Path, limits: dict[str, int]) -> None:
    data_dir.mkdir(parents=True, exist_ok=True)
    limits_path = data_dir / "limits.json"
    tmp_path = data_dir / "limits.json.tmp"
    tmp_path.write_text(json.dumps(limits, indent=2, sort_keys=True), encoding="utf-8")
    tmp_path.replace(limits_path)


def resolve_context_limit(
    model: str | None,
    limits_overrides: dict[str, int],
    explicit_limit: int | None = None,
) -> tuple[int, str]:
    if explicit_limit and explicit_limit > 0:
        return int(explicit_limit), "explicit"

    model_key = (model or "").strip().lower()
    if model_key and model_key in limits_overrides:
        return limits_overrides[model_key], "custom"
    if "*" in limits_overrides:
        return limits_overrides["*"], "custom"

    if model_key.startswith("gemini-"):
        return 1_000_000, "model"
    if model_key.startswith("claude-"):
        if "1m" in model_key:
            return 1_000_000, "model"
        return 200_000, "model"
    if model_key.startswith("gpt-4.1") or model_key.startswith("gpt-5"):
        return 1_000_000, "model"
    if model_key.startswith("o3") or model_key.startswith("o4"):
        return 200_000, "model"
    if model_key.startswith("gpt-4o") or model_key.startswith("gpt-oss"):
        return 128_000, "model"

    return 200_000, "estimated"


def clean_user_preview(raw_content: str) -> str:
    text = raw_content or ""
    m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", text, flags=re.DOTALL)
    if m:
        text = m.group(1)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > 60:
        return text[:57] + "..."
    return text or "Untitled conversation"


def parse_transcript(
    transcript_path: Path,
    limits_overrides: dict[str, int],
    explicit_limit: int | None = None,
    include_history: bool = True,
) -> dict[str, Any]:
    conv_id = transcript_path.parent.parent.parent.name
    stat = transcript_path.stat()
    mtime = stat.st_mtime

    title = "Untitled conversation"
    found_title = False
    model: str | None = None
    history: list[dict[str, Any]] = []
    pending_chars = 0
    last_planner_idx = -1
    compaction_count = 0
    total_steps = 0

    lines: list[dict[str, Any]] = []
    with transcript_path.open("r", encoding="utf-8", errors="replace") as f:
        for raw_line in f:
            raw_line = raw_line.strip()
            if not raw_line:
                continue
            try:
                step = json.loads(raw_line)
            except json.JSONDecodeError:
                continue
            if isinstance(step, dict):
                lines.append(step)

    total_steps = len(lines)

    for idx, step in enumerate(lines):
        step_type = step.get("type", "")
        if not found_title and step_type == "USER_INPUT":
            content = step.get("content")
            if isinstance(content, str) and content.strip():
                title = clean_user_preview(content)
                found_title = True

        if step_type == "PLANNER_RESPONSE":
            if step.get("model"):
                model = str(step["model"])
            input_tokens = int(step.get("input_tokens") or 0)
            cache_read_tokens = int(step.get("cache_read_tokens") or 0)
            output_tokens = int(step.get("output_tokens") or 0)
            prompt_tokens = input_tokens + cache_read_tokens

            if prompt_tokens == 0 and output_tokens == 0:
                continue

            compacted = False
            if history and history[-1]["prompt_tokens"] > 0:
                if prompt_tokens < history[-1]["prompt_tokens"] * 0.7:
                    compacted = True
                    compaction_count += 1

            history.append({
                "step_index": int(step.get("step_index", idx)),
                "prompt_tokens": prompt_tokens,
                "input_tokens": input_tokens,
                "cache_read_tokens": cache_read_tokens,
                "output_tokens": output_tokens,
                "created_at": step.get("created_at"),
                "compacted": compacted,
            })
            last_planner_idx = idx

    if last_planner_idx >= 0:
        for step in lines[last_planner_idx + 1:]:
            if step.get("type") in ("USER_INPUT", "GENERIC"):
                content = step.get("content")
                if isinstance(content, str):
                    pending_chars += len(content)
                elif content is not None:
                    pending_chars += len(json.dumps(content))
    else:
        for step in lines:
            content = step.get("content")
            if isinstance(content, str):
                pending_chars += len(content)

    pending_tokens = round(pending_chars / 4)
    context_limit, limit_source = resolve_context_limit(model, limits_overrides, explicit_limit)

    if history:
        latest = history[-1]
        used_tokens = latest["prompt_tokens"]
        last_output_tokens = latest["output_tokens"]
        last_input_tokens = latest["input_tokens"]
        last_cache_read_tokens = latest["cache_read_tokens"]
        projected_tokens = used_tokens + last_output_tokens + pending_tokens
        cache_hit_pct = round(last_cache_read_tokens / used_tokens * 100, 1) if used_tokens > 0 else 0.0
    else:
        used_tokens = pending_tokens
        last_output_tokens = 0
        last_input_tokens = 0
        last_cache_read_tokens = 0
        projected_tokens = pending_tokens
        cache_hit_pct = 0.0

    remaining_tokens = max(0, context_limit - used_tokens)
    used_pct = round(min(100.0, used_tokens / context_limit * 100), 2) if context_limit > 0 else 0.0
    remaining_pct = round(max(0.0, 100.0 - used_pct), 2)

    projected_used_pct = round(min(100.0, projected_tokens / context_limit * 100), 2) if context_limit > 0 else 0.0
    projected_remaining_pct = round(max(0.0, 100.0 - projected_used_pct), 2)

    # Burn rate: average token growth per PLANNER_RESPONSE step over last up to 5 steps since last compaction
    last_compact_pos = 0
    for i, item in enumerate(history):
        if item["compacted"]:
            last_compact_pos = i
    recent_segment = history[last_compact_pos:]
    if len(recent_segment) >= 2:
        window = recent_segment[-5:]
        deltas = [
            window[i]["prompt_tokens"] - window[i - 1]["prompt_tokens"]
            for i in range(1, len(window))
        ]
        avg_delta = sum(deltas) / len(deltas)
        burn_rate = round(avg_delta) if avg_delta > 0 else 0
    else:
        burn_rate = 0

    est_steps_left: int | None = None
    if burn_rate > 0:
        est_steps_left = math.floor(remaining_tokens / burn_rate)

    if remaining_pct >= 40:
        status = "healthy"
    elif remaining_pct >= 20:
        status = "warning"
    else:
        status = "critical"

    result: dict[str, Any] = {
        "conversation_id": conv_id,
        "title": title,
        "model": model or "unknown",
        "used_tokens": used_tokens,
        "input_tokens": last_input_tokens,
        "cache_read_tokens": last_cache_read_tokens,
        "output_tokens": last_output_tokens,
        "pending_tokens": pending_tokens,
        "projected_tokens": projected_tokens,
        "context_limit": context_limit,
        "limit_source": limit_source,
        "remaining_tokens": remaining_tokens,
        "used_pct": used_pct,
        "remaining_pct": remaining_pct,
        "projected_remaining_pct": projected_remaining_pct,
        "cache_hit_pct": cache_hit_pct,
        "burn_rate": burn_rate,
        "est_steps_left": est_steps_left,
        "status": status,
        "api_calls": len(history),
        "total_steps": total_steps,
        "compaction_count": compaction_count,
        "updated_at": mtime,
        "has_exact_tokens": len(history) > 0,
    }
    if include_history:
        result["history"] = history
    return result


def discover_transcripts(app_data_dir: Path) -> list[Path]:
    brain_dir = app_data_dir / "brain"
    if not brain_dir.is_dir():
        return []
    candidates: list[tuple[float, Path]] = []
    for entry in brain_dir.iterdir():
        if not entry.is_dir():
            continue
        t_path = entry / ".system_generated" / "logs" / "transcript.jsonl"
        if t_path.is_file():
            try:
                candidates.append((t_path.stat().st_mtime, t_path))
            except OSError:
                continue
    candidates.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in candidates[:MAX_RECENT_CONVERSATIONS]]


def build_live_payload(
    data_dir: Path,
    conversation_id: str | None = None,
    explicit_limit: int | None = None,
) -> dict[str, Any]:
    app_data_dir = get_app_data_dir()
    limits_overrides = load_limits_file(data_dir)
    transcripts = discover_transcripts(app_data_dir)

    requested_id = (conversation_id or "").strip()
    target_path: Path | None = None

    if requested_id and requested_id.lower() != "auto":
        candidate = app_data_dir / "brain" / requested_id / ".system_generated" / "logs" / "transcript.jsonl"
        if candidate.is_file():
            target_path = candidate
    if target_path is None and transcripts:
        target_path = transcripts[0]

    recent_list: list[dict[str, Any]] = []
    for t_path in transcripts:
        try:
            summary = parse_transcript(t_path, limits_overrides, include_history=False)
            recent_list.append({
                "conversation_id": summary["conversation_id"],
                "title": summary["title"],
                "model": summary["model"],
                "remaining_pct": summary["remaining_pct"],
                "used_tokens": summary["used_tokens"],
                "context_limit": summary["context_limit"],
                "status": summary["status"],
                "updated_at": summary["updated_at"],
            })
        except Exception as exc:
            print(f"[context-meter] Error summarizing {t_path}: {exc}", file=sys.stderr)

    if target_path is None:
        return {
            "found": False,
            "requested_conversation_id": requested_id or "auto",
            "app_data_dir": str(app_data_dir),
            "recent_conversations": recent_list,
            "error": "No Antigravity conversation transcripts found.",
        }

    current = parse_transcript(
        target_path,
        limits_overrides,
        explicit_limit=explicit_limit,
        include_history=True,
    )
    current["found"] = True
    current["requested_conversation_id"] = requested_id or "auto"
    current["recent_conversations"] = recent_list
    return current


def format_summary_text(payload: dict[str, Any]) -> str:
    if not payload.get("found"):
        return payload.get("error", "No conversation transcript found.")

    status_label = {
        "healthy": "Healthy",
        "warning": "Warning (consider /compact soon)",
        "critical": "Critical (run /compact now to avoid context loss)",
    }.get(payload["status"], payload["status"])

    lines = [
        f"Context Meter — {payload['title']} ({payload['conversation_id']})",
        f"- Model: {payload['model']}",
        f"- Remaining: {payload['remaining_pct']}% ({payload['remaining_tokens']:,} tokens left)",
        f"- Used: {payload['used_tokens']:,} / {payload['context_limit']:,} tokens ({payload['used_pct']}%, limit source: {payload['limit_source']})",
        f"- Cache Hit Rate: {payload['cache_hit_pct']}% | Projected Next Turn: {payload['projected_tokens']:,} tokens ({payload['projected_remaining_pct']}% remaining)",
        f"- Status: {status_label}",
    ]
    if payload.get("burn_rate", 0) > 0:
        steps_str = str(payload["est_steps_left"]) if payload.get("est_steps_left") is not None else "N/A"
        lines.append(f"- Burn Rate: ~{payload['burn_rate']:,} tokens/step (est. {steps_str} steps left)")
    return "\n".join(lines)


def get_tools_spec() -> list[dict[str, Any]]:
    return [
        {
            "name": "check_context_window",
            "title": "Context Meter",
            "description": (
                "Check live remaining context window percentage, exact token usage, "
                "cache hit rate, burn rate, and compaction history for an Antigravity conversation."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "conversation_id": {
                        "type": "string",
                        "description": "Conversation UUID or 'auto' for the most recently updated conversation.",
                    },
                    "context_limit": {
                        "type": "integer",
                        "description": "Optional explicit context window limit in tokens for this check.",
                    },
                },
                "additionalProperties": False,
            },
            "_meta": {
                "ui": {"resourceUri": APP_URI},
                "com.google.antigravity/ui": {
                    "entrypoints": [
                        {"type": "aux_pane", "title": "Context Meter"},
                        {"type": "global", "title": "Context Meter"},
                    ]
                },
            },
        },
        {
            "name": "get_live_context",
            "title": "Get Live Context",
            "description": "App-only polling endpoint returning live context window telemetry.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "conversation_id": {
                        "type": "string",
                        "description": "Conversation UUID or 'auto'.",
                    }
                },
                "additionalProperties": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "set_context_limit",
            "title": "Set Context Limit",
            "description": "App-only endpoint to persist a custom context window limit for a model.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "model": {"type": "string"},
                    "limit": {"type": ["integer", "null"]},
                    "conversation_id": {"type": "string"},
                },
                "required": ["model"],
                "additionalProperties": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
    ]


def get_resources_spec() -> list[dict[str, Any]]:
    return [
        {
            "uri": APP_URI,
            "name": "Context Meter UI",
            "description": "Live context window monitor web app",
            "mimeType": "text/html;profile=mcp-app",
            "_meta": {"ui": {"prefersBorder": False}},
        }
    ]


def handle_request(msg: dict[str, Any], data_dir: Path) -> dict[str, Any] | None:
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "notifications/initialized":
        return None

    if req_id is None:
        return None

    def ok(result: Any) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    def err(code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}

    if method == "initialize":
        client_proto = params.get("protocolVersion") or PROTOCOL_VERSION
        return ok({
            "protocolVersion": client_proto,
            "capabilities": {
                "tools": {"listChanged": False},
                "resources": {"subscribe": False, "listChanged": False},
            },
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
        })

    if method == "ping":
        return ok({})

    if method == "tools/list":
        return ok({"tools": get_tools_spec()})

    if method == "resources/list":
        return ok({"resources": get_resources_spec()})

    if method == "resources/read":
        uri = params.get("uri")
        if uri != APP_URI:
            return err(-32602, f"Unknown resource URI: {uri}")
        if not UI_HTML_PATH.is_file():
            return err(-32603, f"UI bundle not found at {UI_HTML_PATH}")
        html = UI_HTML_PATH.read_text(encoding="utf-8")
        return ok({
            "contents": [
                {
                    "uri": APP_URI,
                    "mimeType": "text/html;profile=mcp-app",
                    "text": html,
                }
            ]
        })

    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if not isinstance(args, dict):
            return err(-32602, "Tool arguments must be an object")

        if name == "check_context_window":
            conv_id = args.get("conversation_id")
            explicit_limit = args.get("context_limit")
            if explicit_limit is not None:
                try:
                    explicit_limit = int(explicit_limit)
                except (TypeError, ValueError):
                    return err(-32602, "context_limit must be an integer")
            payload = build_live_payload(data_dir, conv_id, explicit_limit)
            return ok({
                "content": [{"type": "text", "text": format_summary_text(payload)}],
                "structuredContent": payload,
            })

        if name == "get_live_context":
            conv_id = args.get("conversation_id")
            payload = build_live_payload(data_dir, conv_id)
            return ok({
                "content": [{"type": "text", "text": format_summary_text(payload)}],
                "structuredContent": payload,
            })

        if name == "set_context_limit":
            model = str(args.get("model") or "").strip().lower()
            if not model:
                return err(-32602, "model is required")
            limit_val = args.get("limit")
            limits = load_limits_file(data_dir)
            if limit_val is None:
                limits.pop(model, None)
            else:
                try:
                    parsed_limit = int(limit_val)
                    if parsed_limit <= 0:
                        return err(-32602, "limit must be positive")
                    limits[model] = parsed_limit
                except (TypeError, ValueError):
                    return err(-32602, "limit must be an integer or null")
            save_limits_file(data_dir, limits)
            payload = build_live_payload(data_dir, args.get("conversation_id"))
            return ok({
                "content": [{"type": "text", "text": format_summary_text(payload)}],
                "structuredContent": payload,
            })

        return err(-32601, f"Unknown tool: {name}")

    return err(-32601, f"Method not found: {method}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Context Meter MCP Server")
    parser.add_argument("--data-dir", default="", help="Persistent data directory for plugin settings")
    args, _ = parser.parse_known_args()

    data_dir = Path(args.data_dir).expanduser() if args.data_dir else (PLUGIN_ROOT / ".data")

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            print(f"[context-meter] Invalid JSON: {exc}", file=sys.stderr)
            continue

        try:
            response = handle_request(msg, data_dir)
        except Exception as exc:
            print(f"[context-meter] Unhandled error: {exc}", file=sys.stderr)
            req_id = msg.get("id")
            if req_id is not None:
                response = {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32603, "message": str(exc)},
                }
            else:
                response = None

        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
