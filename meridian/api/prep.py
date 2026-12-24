"""The pack review endpoint (P5-C).

It depends on `CurrentPrincipal`, which re-reads the caller's active membership on every
request. This router once used `current_session` + `current_workspace`, neither of which
checks membership, so a revoked member kept access until the session expired.
"""

import uuid

from fastapi import APIRouter

from meridian import prep
from meridian.api import deps

router = APIRouter(prefix="/api/meetings/{meeting_id}", tags=["prep"])


@router.get("/pack-review")
def get_pack_review(
    meeting_id: uuid.UUID,
    principal: deps.CurrentPrincipal,
) -> prep.PackReview:
    """Stale material, missing material and open commitments for the latest pack (P5-C).

    Clearance-filtered: hidden documents appear only as the `*_withheld` counts (ADR-018).
    """
    return prep.pack_review(
        meeting_id, clearance=principal.clearance, workspace_id=principal.workspace_id
    )
