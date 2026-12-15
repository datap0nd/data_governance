"""Dashboard: failed production Flows, the SQL tables and materialized views, and each one's "data up to" query."""
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app import data_overview

router = APIRouter(prefix="/api/overview", tags=["overview"])


class UpToQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str | None = Field(default=None, max_length=40_000)
    monitored: bool = True


class TriedQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(max_length=40_000)


@router.get("")
def overview():
    return data_overview.overview()


@router.post("/refresh")
def refresh():
    """Run every monitored relation's query now (read-only) and return the dashboard data."""
    data_overview.read()
    return data_overview.overview()


@router.get("/up-to")
def queries():
    """Every table and view with its query, for Settings > Dashboard."""
    return data_overview.queries()


@router.put("/up-to/{source_id}")
def save(source_id: int, body: UpToQuery, request: Request):
    actor = getattr(request.state, "actor", None) or "Someone not signed in"
    try:
        return data_overview.save(source_id, body.query, body.monitored, actor)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except data_overview.QueryError as exc:
        raise HTTPException(400, str(exc)) from None


@router.post("/up-to/{source_id}/read")
def read(source_id: int):
    """Run one relation's saved query now."""
    try:
        data_overview.up_to_of(source_id)
        data_overview.read([source_id])
        return data_overview.up_to_of(source_id)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None


@router.post("/up-to/{source_id}/try")
def try_query(source_id: int, body: TriedQuery):
    """Run a query that is not saved yet; nothing is stored."""
    try:
        return data_overview.try_query(source_id, body.query)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from None
    except data_overview.QueryError as exc:
        raise HTTPException(400, str(exc)) from None
