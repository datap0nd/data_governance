"""Dashboard: failed production Flows, and the SQL tables and materialized views."""
from fastapi import APIRouter

from app import data_overview

router = APIRouter(prefix="/api/overview", tags=["overview"])


@router.get("")
def overview():
    # The dates the super view script gives are read again in the background when they are due.
    data_overview.read_if_due()
    return data_overview.overview()


@router.post("/refresh")
def refresh():
    """Run the super view script now (a read-only query) and return the dashboard data."""
    data_overview.read_up_to()
    return data_overview.overview()
