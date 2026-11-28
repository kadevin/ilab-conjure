from __future__ import annotations

import base64
import json

TERMINAL_TASK_STATUSES = frozenset({"completed", "failed", "partial_failed"})


def encode_history_cursor(created_at: str, task_id: str) -> str:
    raw = json.dumps(
        {"created_at": created_at, "task_id": task_id},
        ensure_ascii=False,
    ).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_history_cursor(
    cursor: str | None,
) -> tuple[str, str] | None:
    if not cursor:
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        payload = json.loads(
            base64.urlsafe_b64decode(
                padded.encode("ascii")
            ).decode("utf-8")
        )
    except (ValueError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    created_at = str(payload.get("created_at") or "")
    task_id = str(payload.get("task_id") or "")
    return (
        (created_at, task_id)
        if created_at and task_id
        else None
    )
