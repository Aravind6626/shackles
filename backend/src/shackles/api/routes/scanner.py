"""Scanner routes for staff — decode QR, mark attendance, issue kits, on-spot profiles."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from shackles.api.deps import CurrentStaff, require_permission
from shackles.db.session import get_session
from shackles.errors import ALREADY_EXISTS, DomainError
from shackles.models.enums import Permission
from shackles.models.user import User
from shackles.repositories.on_spot_profile_repo import OnSpotProfileRepository
from shackles.schemas.on_spot_profile import (
    OnSpotProfileCreate,
    OnSpotProfileRead,
)
from shackles.services.rate_limit import LIMIT_SCANNER, limiter
from shackles.services.scanner_service import ScannerService


router = APIRouter(prefix="/scanner", tags=["scanner"])


# ---- Request / response shapes --------------------------------------

class DecodeRequest(BaseModel):
    qr_data: str = Field(min_length=4, max_length=2000)


class AttendanceRequest(BaseModel):
    user_id: UUID
    event_id: UUID
    station_id: str = Field(min_length=1, max_length=100)
    operation_id: str | None = Field(default=None, max_length=200)


class KitRequest(BaseModel):
    user_id: UUID
    station_id: str = Field(min_length=1, max_length=100)
    operation_id: str | None = Field(default=None, max_length=200)


class CheckRegistrationRequest(BaseModel):
    event_id: UUID
    qr_data: str | None = Field(default=None, max_length=2000)
    shackles_id: str | None = Field(default=None, max_length=40)


class ScannerRegisterEventRequest(BaseModel):
    shackles_id: str = Field(min_length=2, max_length=40)
    event_id: UUID
    station_id: str = Field(default="SCANNER", max_length=100)


class ScannerCreateTeamRequest(BaseModel):
    scanned_shackles_id: str = Field(min_length=2, max_length=40)
    member_shackles_ids: list[str] = Field(default_factory=list, max_length=20)
    event_id: UUID
    team_name: str = Field(min_length=3, max_length=60)
    lock_status: str = Field(default="LOCKED")
    station_id: str = Field(default="SCANNER", max_length=100)


class ScannerAddToTeamRequest(BaseModel):
    team_id: UUID
    user_id: UUID | None = None
    shackles_id: str | None = Field(default=None, max_length=40)
    station_id: str = Field(default="SCANNER", max_length=100)
    operation_id: str | None = Field(default=None, max_length=200)
    lock_if_full: bool = True


class ScannerResult(BaseModel):
    success: bool
    message: str | None = None
    already_processed: bool = False
    already_attended: bool = False
    already_issued: bool = False
    event_name: str | None = None


# ---- Endpoints ------------------------------------------------------

@router.post("/decode")
@limiter.limit(LIMIT_SCANNER)
async def decode_qr(
    request: Request,
    response: Response,
    payload: DecodeRequest,
    staff: CurrentStaff,
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Decode a QR payload and look up the user."""
    service = ScannerService(session)
    return await service.decode_and_lookup(payload.qr_data)


@router.post("/attendance", response_model=ScannerResult)
@limiter.limit(LIMIT_SCANNER)
async def mark_attendance(
    request: Request,
    response: Response,
    payload: AttendanceRequest,
    staff: User = Depends(require_permission(Permission.SCAN_ATTENDANCE)),
    session: AsyncSession = Depends(get_session),
) -> ScannerResult:
    """Mark attendance for a user on a specific event."""
    service = ScannerService(session)
    result = await service.mark_attendance(
        user_id=payload.user_id,
        event_id=payload.event_id,
        station_id=payload.station_id,
        operation_id=payload.operation_id,
    )
    await session.commit()
    return ScannerResult(**result)


@router.post("/kit", response_model=ScannerResult)
@limiter.limit(LIMIT_SCANNER)
async def issue_kit(
    request: Request,
    response: Response,
    payload: KitRequest,
    staff: User = Depends(require_permission(Permission.SCAN_KIT)),
    session: AsyncSession = Depends(get_session),
) -> ScannerResult:
    """Issue a kit to a user. Idempotent per operation_id."""
    service = ScannerService(session)
    result = await service.issue_kit(
        user_id=payload.user_id,
        station_id=payload.station_id,
        operation_id=payload.operation_id,
    )
    await session.commit()
    return ScannerResult(**result)


@router.get("/kits-count")
async def kits_issued_count(
    staff: User = Depends(require_permission(Permission.SCAN_KIT)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Return total number of kits issued."""
    service = ScannerService(session)
    return {"count": await service.get_kits_issued_count()}


@router.post("/check-registration")
@limiter.limit(LIMIT_SCANNER)
async def check_registration_status(
    request: Request,
    response: Response,
    payload: CheckRegistrationRequest,
    staff: User = Depends(require_permission(Permission.SCAN_ATTENDANCE)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Check if a participant (by QR or Shackles ID) is registered for a specific event."""
    service = ScannerService(session)
    return await service.check_registration_status(
        event_id=payload.event_id,
        qr_data=payload.qr_data,
        shackles_id=payload.shackles_id,
    )


@router.post("/register-event")
@limiter.limit(LIMIT_SCANNER)
async def scanner_register_event(
    request: Request,
    response: Response,
    payload: ScannerRegisterEventRequest,
    staff: User = Depends(require_permission(Permission.ONSPOT_INDIVIDUAL_REG)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """On-spot individual event registration directly from the scanner."""
    service = ScannerService(session)
    result = await service.register_individual_onspot(
        shackles_id=payload.shackles_id,
        event_id=payload.event_id,
        station_id=payload.station_id,
    )
    await session.commit()
    return result


@router.post("/create-team")
@limiter.limit(LIMIT_SCANNER)
async def scanner_create_team(
    request: Request,
    response: Response,
    payload: ScannerCreateTeamRequest,
    staff: User = Depends(require_permission(Permission.ONSPOT_TEAM_REG)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """On-spot team creation directly from the scanner."""
    service = ScannerService(session)
    result = await service.create_team_onspot(
        scanned_shackles_id=payload.scanned_shackles_id,
        member_shackles_ids=payload.member_shackles_ids,
        event_id=payload.event_id,
        team_name=payload.team_name,
        lock_status=payload.lock_status,
        station_id=payload.station_id,
    )
    await session.commit()
    return result


@router.get("/teams")
async def scanner_list_teams(
    event_id: UUID,
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=100, ge=1, le=200),
    staff: User = Depends(require_permission(Permission.ONSPOT_TEAM_REG)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """List existing teams for a TEAM event so staff can add scanned participants."""
    service = ScannerService(session)
    return await service.list_teams_for_event(event_id=event_id, search=q, limit=limit)


@router.post("/add-to-team")
@limiter.limit(LIMIT_SCANNER)
async def scanner_add_to_team(
    request: Request,
    response: Response,
    payload: ScannerAddToTeamRequest,
    staff: User = Depends(require_permission(Permission.ONSPOT_TEAM_REG)),
    session: AsyncSession = Depends(get_session),
) -> dict:
    """Add a scanned/verified participant to an existing OPEN or DRAFT team."""
    service = ScannerService(session)
    result = await service.add_member_to_team(
        team_id=payload.team_id,
        user_id=payload.user_id,
        shackles_id=payload.shackles_id,
        station_id=payload.station_id,
        operation_id=payload.operation_id,
        lock_if_full=payload.lock_if_full,
    )
    await session.commit()
    return result


@router.get("/history")
async def scan_history(
    station_id: str,
    staff: CurrentStaff,
    session: AsyncSession = Depends(get_session),
    limit: int = Query(default=20, ge=1, le=200),
) -> list[dict]:
    """Return recent scans for a station."""
    service = ScannerService(session)
    return await service.list_recent_scans(station_id, limit=limit)


@router.post(
    "/on-spot/{user_id}",
    response_model=OnSpotProfileRead,
    status_code=201,
)
async def create_on_spot_profile(
    user_id: UUID,
    payload: OnSpotProfileCreate,
    staff: User = Depends(require_permission(Permission.ONSPOT_INDIVIDUAL_REG)),
    session: AsyncSession = Depends(get_session),
) -> OnSpotProfileRead:
    """Record on-spot registration kiosk metadata for a participant."""
    repo = OnSpotProfileRepository(session)
    if await repo.has_profile(user_id):
        raise DomainError(
            ALREADY_EXISTS,
            "An on-spot profile already exists for this user.",
        )
    profile = await repo.create(
        user_id=user_id,
        created_by_user_id=staff.id,
        station_id=payload.station_id,
        device_id=payload.device_id,
        referral_source=payload.referral_source,
        notes=payload.notes,
    )
    await session.commit()
    return OnSpotProfileRead.model_validate(profile)


@router.get("/on-spot/{user_id}", response_model=OnSpotProfileRead)
async def get_on_spot_profile(
    user_id: UUID,
    staff: CurrentStaff,
    session: AsyncSession = Depends(get_session),
) -> OnSpotProfileRead:
    """Fetch on-spot kiosk registration metadata for a participant."""
    repo = OnSpotProfileRepository(session)
    profile = await repo.get_by_user_id_or_raise(user_id)
    return OnSpotProfileRead.model_validate(profile)