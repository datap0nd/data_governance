"""Data validation: the review queue of what the checks on succeeded Flow runs found."""
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app import flow_folder_access, flow_validation
from app.local_access import is_local_request

router = APIRouter(prefix="/api/validation", tags=["data-validation"])


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["valid", "invalid", "fixed", "reopen"]
    # Needed for "invalid" (why it is not an issue) and "fixed" (how it was fixed).
    comment: str | None = Field(default=None, max_length=flow_validation.COMMENT_MAX)


def _owner(owner: str | None) -> str | None:
    if owner not in (None, "", "all", "none") and not str(owner).isdigit():
        raise HTTPException(400, "Unknown owner.")
    return owner


@router.get("/issues")
def issues(view: Literal["open", "wrong", "fixed", "invalid"] = "open", owner: str | None = None):
    flow_validation.ensure_started()
    return flow_validation.listing(view, _owner(owner))


@router.get("/count")
def count(owner: str | None = None):
    return {"open": flow_validation.open_count(_owner(owner))}


@router.post("/issues/{issue_id}/decision")
def decide(issue_id: int, body: Decision, request: Request):
    actor = getattr(request.state, "actor", None) or "Someone not signed in"
    try:
        return flow_validation.decide(issue_id, body.decision, actor, body.comment)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except flow_validation.CommentNeeded as exc:
        raise HTTPException(400, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None


@router.post("/issues/{issue_id}/folders/{index}/open")
def open_folder(issue_id: int, index: int, request: Request):
    """Open the folder on the Metronome computer itself; anyone else gets the path to copy."""
    try:
        path = flow_validation.folder_of(issue_id, index)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    if is_local_request(request) and flow_folder_access.interactive_session():
        import os
        if not Path(path).is_dir():
            raise HTTPException(409, "This folder is no longer there. Older run folders are removed as new runs arrive.")
        os.startfile(path)
        return {"path": path, "opened": True}
    return {"path": path, "opened": False}
