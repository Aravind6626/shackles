"""ScannerService — QR scan processing for attendance, kit distribution, and on-spot registration.

All operations are logged to RegistrationOperation for audit and
offline-sync deduplication.
"""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from shackles.config import settings
from shackles.errors import (
    ALREADY_REGISTERED,
    EVENT_NOT_FOUND,
    NOT_REGISTERED,
    TEAM_FULL,
    TEAM_LOCKED,
    TEAM_NOT_FOUND,
    USER_NOT_FOUND,
    DomainError,
)
from shackles.models.enums import (
    EventParticipationMode,
    KitStatus,
    RegistrationOperationType,
    RegistrationSource,
    RegistrationSyncStatus,
    TeamMemberRole,
    TeamStatus,
)
from shackles.models.team import Team
from shackles.models.user import User
from shackles.repositories.event_registration_repo import (
    EventRegistrationRepository,
)
from shackles.repositories.event_repo import EventRepository
from shackles.repositories.registration_operation_repo import (
    RegistrationOperationRepository,
)
from shackles.repositories.team_repo import TeamRepository
from shackles.repositories.user_repo import UserRepository
from shackles.services.qr import decode_qr_payload


class ScannerService:
    """Processes QR scans for attendance, kit, and on-spot event/team registration."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.users = UserRepository(session)
        self.events = EventRepository(session)
        self.registrations = EventRegistrationRepository(session)
        self.teams = TeamRepository(session)
        self.operations = RegistrationOperationRepository(session)

    # ========================================================
    # Scan lookup (returns registered + available events)
    # ========================================================

    async def decode_and_lookup(self, qr_data: str) -> dict:
        """Decode a QR payload and look up the participant + event status."""
        user = await self._resolve_verified_user_from_qr(qr_data)

        registrations = await self.registrations.list_by_user(
            user.id, year=settings.active_year
        )
        registered_event_ids = {reg.event_id for reg in registrations}

        all_events = await self.events.list_active(settings.active_year, limit=200)
        available_events = [
            {
                "id": str(ev.id),
                "name": ev.name,
                "type": ev.type,
                "category": ev.category,
                "participation_mode": ev.participation_mode,
                "team_min_size": ev.team_min_size,
                "team_max_size": ev.team_max_size,
            }
            for ev in all_events
            if ev.id not in registered_event_ids
        ]

        return {
            "user": {
                "id": str(user.id),
                "first_name": user.first_name,
                "last_name": user.last_name,
                "shackles_id": user.shackles_id,
                "email": user.email,
                "phone": user.phone,
                "college_name": user.college_name,
                "department": user.department,
                "year_of_study": user.year_of_study,
                "registration_type": user.registration_type,
                "kit_status": user.kit_status,
            },
            "payment_verified": True,
            "registrations": [
                {
                    "event_id": str(reg.event_id),
                    "event_name": reg.event.name if reg.event else "",
                    "event_type": reg.event.type if reg.event else None,
                    "attended": reg.attended,
                    "team_name": reg.team_name,
                    "member_role": reg.member_role,
                }
                for reg in registrations
            ],
            "available_events": available_events,
            "kit_status": user.kit_status,
        }

    # ========================================================
    # Event-specific registration check (QR or Shackles ID)
    # ========================================================

    async def check_registration_status(
        self,
        *,
        event_id: UUID,
        qr_data: str | None = None,
        shackles_id: str | None = None,
    ) -> dict:
        """Check whether a participant (by QR or Shackles ID) is registered for an event."""
        if not qr_data and not shackles_id:
            raise DomainError("INVALID_INPUT", "Provide either qr_data or shackles_id.")

        if qr_data:
            user = await self._resolve_verified_user_from_qr(qr_data)
        else:
            normalized_id = (shackles_id or "").strip().upper()
            user = await self.users.get_by_shackles_id(normalized_id)
            if user is None:
                raise DomainError(USER_NOT_FOUND, f"Participant '{normalized_id}' not found.")
            payment = await self._get_payment(user.id)
            if payment is None or payment.status != "VERIFIED" or (
                payment.year is not None and payment.year != settings.active_year
            ):
                raise DomainError(
                    "PAYMENT_NOT_VERIFIED",
                    "Payment not verified for the current year.",
                )

        event = await self.events.get(event_id)
        if event is None or event.year != settings.active_year or not event.is_active:
            raise DomainError(EVENT_NOT_FOUND, "Event not found for the active year.")

        registration = await self.registrations.get_by_user_and_event(user.id, event.id)
        return {
            "registered": registration is not None,
            "attended": bool(registration.attended) if registration else False,
            "team_name": registration.team_name if registration else None,
            "participant": {
                "id": str(user.id),
                "first_name": user.first_name,
                "last_name": user.last_name,
                "name": f"{user.first_name} {user.last_name or ''}".strip(),
                "shackles_id": user.shackles_id,
                "college_name": user.college_name,
                "kit_status": user.kit_status,
                "registration_type": user.registration_type,
            },
            "event": {
                "id": str(event.id),
                "name": event.name,
                "type": event.type or "OTHER",
                "category": event.category,
                "participation_mode": event.participation_mode,
                "team_min_size": event.team_min_size,
                "team_max_size": event.team_max_size,
            },
        }

    # ========================================================
    # Attendance
    # ========================================================

    async def mark_attendance(
        self,
        *,
        user_id: UUID,
        event_id: UUID,
        station_id: str,
        operation_id: str | None = None,
        synced_at: datetime | None = None,
    ) -> dict:
        """Mark a user as attended for a specific event."""
        if operation_id and await self.operations.operation_exists(operation_id):
            existing = await self.operations.get_by_operation_id_or_raise(
                operation_id
            )
            return {
                "success": True,
                "already_processed": True,
                "status": existing.status,
            }

        payment = await self._get_payment(user_id)
        if payment is None or payment.status != "VERIFIED" or (
            payment.year is not None and payment.year != settings.active_year
        ):
            raise DomainError(
                "PAYMENT_NOT_VERIFIED",
                "Payment is not verified for the current year.",
            )

        registration = await self.registrations.get_by_user_and_event(
            user_id, event_id
        )
        if registration is None:
            raise DomainError(
                NOT_REGISTERED,
                "Participant is not registered for this event.",
            )

        if registration.team_id is not None:
            team = await self.teams.get(registration.team_id)
            if team is None or team.status != "LOCKED":
                raise DomainError(
                    TEAM_LOCKED,
                    "Team registration must be locked before marking attendance.",
                )

        if registration.attended:
            await self._log_operation(
                operation_id=operation_id,
                station_id=station_id,
                operation_type=RegistrationOperationType.ATTENDANCE,
                participant_id=user_id,
                event_name=registration.event.name if registration.event else None,
                status=RegistrationSyncStatus.APPLIED,
                processed_at=datetime.now(timezone.utc),
            )
            return {
                "success": True,
                "already_attended": True,
                "message": "Already marked present.",
                "event_name": registration.event.name if registration.event else None,
            }

        registration.attended = True
        registration.attended_at = synced_at or datetime.now(timezone.utc)
        registration.station_id = station_id
        await self.session.flush()

        await self._log_operation(
            operation_id=operation_id,
            station_id=station_id,
            operation_type=RegistrationOperationType.ATTENDANCE,
            participant_id=user_id,
            event_name=registration.event.name if registration.event else None,
            status=RegistrationSyncStatus.APPLIED,
            processed_at=datetime.now(timezone.utc),
        )

        return {
            "success": True,
            "message": "Attendance marked.",
            "event_name": registration.event.name if registration.event else None,
        }

    # ========================================================
    # Kit issuing & counter
    # ========================================================

    async def get_kits_issued_count(self) -> int:
        """Return total number of kits issued."""
        stmt = (
            select(func.count())
            .select_from(User)
            .where(User.kit_status == KitStatus.ISSUED.value)
        )
        result = await self.session.execute(stmt)
        return int(result.scalar_one() or 0)

    async def issue_kit(
        self,
        *,
        user_id: UUID,
        station_id: str,
        operation_id: str | None = None,
    ) -> dict:
        """Issue a kit to the user. Idempotent."""
        if operation_id and await self.operations.operation_exists(operation_id):
            return {"success": True, "already_processed": True}

        payment = await self._get_payment(user_id)
        if payment is None or payment.status != "VERIFIED" or (
            payment.year is not None and payment.year != settings.active_year
        ):
            raise DomainError(
                "PAYMENT_NOT_VERIFIED",
                "Payment is not verified for the current year.",
            )

        user = (
            await self.session.execute(
                select(User).where(User.id == user_id).with_for_update()
            )
        ).scalar_one_or_none()
        if user is None:
            raise DomainError(USER_NOT_FOUND, "User not found.")

        if user.kit_status == KitStatus.ISSUED.value:
            await self._log_operation(
                operation_id=operation_id,
                station_id=station_id,
                operation_type=RegistrationOperationType.KIT,
                participant_id=user_id,
                event_name=None,
                status=RegistrationSyncStatus.APPLIED,
                processed_at=datetime.now(timezone.utc),
            )
            return {
                "success": True,
                "already_issued": True,
                "message": "Kit already issued.",
            }

        user.kit_status = KitStatus.ISSUED.value
        user.kit_issued_at = datetime.now(timezone.utc)
        user.kit_issued_by = station_id
        await self.session.flush()

        await self._log_operation(
            operation_id=operation_id,
            station_id=station_id,
            operation_type=RegistrationOperationType.KIT,
            participant_id=user_id,
            event_name=None,
            status=RegistrationSyncStatus.APPLIED,
            processed_at=datetime.now(timezone.utc),
        )

        return {
            "success": True,
            "message": f"Kit issued to {user.first_name}.",
        }

    # ========================================================
    # On-spot registration from scanner
    # ========================================================

    async def register_individual_onspot(
        self,
        *,
        shackles_id: str,
        event_id: UUID,
        station_id: str = "SCANNER",
    ) -> dict:
        """Register a verified participant for an individual event from the scanner."""
        from shackles.services.registration_service import RegistrationService

        normalized_id = shackles_id.strip().upper()
        user = await self.users.get_by_shackles_id(normalized_id)
        if user is None:
            raise DomainError(USER_NOT_FOUND, f"Participant '{normalized_id}' not found.")

        reg_service = RegistrationService(self.session)
        reg = await reg_service.register_individual(user.id, event_id)
        reg.source = RegistrationSource.ON_SPOT.value
        reg.station_id = station_id
        await self.session.flush()

        event = await self.events.get(event_id)
        return {
            "success": True,
            "registration_id": str(reg.id),
            "event_name": event.name if event else None,
            "message": "Participant registered for event. Scan again to mark attendance.",
        }

    async def create_team_onspot(
        self,
        *,
        scanned_shackles_id: str,
        member_shackles_ids: list[str],
        event_id: UUID,
        team_name: str,
        lock_status: str = "LOCKED",
        station_id: str = "SCANNER",
    ) -> dict:
        """Create (and optionally lock) a team from the scanner modal."""
        from shackles.services.team_service import TeamService

        leader_id = scanned_shackles_id.strip().upper()
        all_ids = [leader_id, *[m.strip().upper() for m in member_shackles_ids if m and m.strip()]]
        if len(set(all_ids)) != len(all_ids):
            raise DomainError("INVALID_INPUT", "Duplicate or captain Shackles ID found in member list.")

        lock = lock_status.upper() == "LOCKED"
        team_service = TeamService(self.session)
        team = await team_service.bulk_register_by_shackles_ids(
            event_id=event_id,
            team_name=team_name.strip(),
            shackles_ids=all_ids,
            leader_shackles_id=leader_id,
            lock=lock,
            mark_attended=False,
            station_id=station_id,
        )
        return {
            "success": True,
            "team_id": str(team.id),
            "team_code": team.team_code,
            "total_members": team.member_count,
            "status": team.status,
            "message": (
                f'Team "{team.name}" created and locked.'
                if team.status == "LOCKED"
                else f'Draft team "{team.name}" saved.'
            ),
        }

    async def list_teams_for_event(
        self,
        *,
        event_id: UUID,
        search: str | None = None,
        limit: int = 100,
    ) -> dict:
        """List existing non-cancelled teams for a TEAM event (for scanner team-add)."""
        from sqlalchemy.orm import selectinload

        from shackles.models.event_registration import EventRegistration

        event = await self.events.get(event_id)
        if event is None or event.year != settings.active_year or not event.is_active:
            raise DomainError(EVENT_NOT_FOUND, "Event not found for the active year.")
        if event.participation_mode != EventParticipationMode.TEAM.value:
            raise DomainError("INVALID_INPUT", "Selected event is not a team event.")

        max_size = event.team_max_size or 4
        min_size = event.team_min_size or 2

        stmt = (
            select(Team)
            .where(
                Team.event_id == event_id,
                Team.status != TeamStatus.CANCELLED.value,
            )
            .options(
                selectinload(Team.members).selectinload(EventRegistration.user),
            )
            .order_by(Team.name.asc())
            .limit(limit)
        )
        rows = list((await self.session.execute(stmt)).scalars().all())

        q = (search or "").strip().lower()
        if q:
            rows = [
                t
                for t in rows
                if q in t.name.lower()
                or q in (t.team_code or "").lower()
                or q in (t.join_code or "").lower()
                or any(
                    m.user
                    and (
                        q in (m.user.shackles_id or "").lower()
                        or q in f"{m.user.first_name} {m.user.last_name or ''}".lower()
                    )
                    for m in t.members
                )
            ]

        # Open / draft teams with available slots first
        def _sort_key(t: Team) -> tuple[int, str]:
            is_open = t.status in (TeamStatus.OPEN.value, TeamStatus.DRAFT.value)
            has_slot = t.member_count < max_size
            rank = 0 if (is_open and has_slot) else 1 if is_open else 2
            return (rank, t.name.lower())

        rows.sort(key=_sort_key)

        items = []
        for t in rows:
            members = []
            leader_name = None
            leader_shackles_id = None
            for m in t.members:
                u = m.user
                full_name = f"{u.first_name} {u.last_name or ''}".strip() if u else "Unknown"
                sid = u.shackles_id if u else None
                if m.member_role == TeamMemberRole.LEADER.value or (
                    t.leader_user_id and u and u.id == t.leader_user_id
                ):
                    leader_name = full_name
                    leader_shackles_id = sid
                members.append(
                    {
                        "user_id": str(m.user_id),
                        "name": full_name,
                        "shackles_id": sid,
                        "role": m.member_role,
                    }
                )
            member_count = max(t.member_count, len(t.members))
            items.append(
                {
                    "id": str(t.id),
                    "name": t.name,
                    "team_code": t.team_code,
                    "join_code": t.join_code,
                    "status": t.status,
                    "member_count": member_count,
                    "max_size": max_size,
                    "is_full": member_count >= max_size,
                    "leader_name": leader_name,
                    "leader_shackles_id": leader_shackles_id,
                    "members": members,
                }
            )

        return {
            "event": {
                "id": str(event.id),
                "name": event.name,
                "min_size": min_size,
                "max_size": max_size,
            },
            "teams": items,
        }

    async def add_member_to_team(
        self,
        *,
        team_id: UUID,
        user_id: UUID | None = None,
        shackles_id: str | None = None,
        station_id: str = "SCANNER",
        operation_id: str | None = None,
        lock_if_full: bool = True,
    ) -> dict:
        """Add a verified participant to an existing OPEN/DRAFT team from the scanner."""
        from shackles.repositories.paper_submission_repo import PaperSubmissionRepository
        from shackles.services.team_service import TeamService

        if operation_id and await self.operations.operation_exists(operation_id):
            return {"success": True, "already_processed": True}

        if user_id is None and not (shackles_id and shackles_id.strip()):
            raise DomainError("INVALID_INPUT", "Provide either user_id or shackles_id.")

        if user_id is not None:
            user = await self.users.get(user_id)
        else:
            normalized_id = (shackles_id or "").strip().upper()
            user = await self.users.get_by_shackles_id(normalized_id)
        if user is None:
            raise DomainError(USER_NOT_FOUND, "Participant not found.")

        payment = await self._get_payment(user.id)
        if (
            payment is None
            or payment.status != "VERIFIED"
            or (payment.year is not None and payment.year != settings.active_year)
        ):
            raise DomainError(
                "PAYMENT_NOT_VERIFIED",
                "Payment is not verified for the current year.",
            )

        team = (
            await self.session.execute(
                select(Team).where(Team.id == team_id).with_for_update()
            )
        ).scalar_one_or_none()
        if team is None:
            raise DomainError(TEAM_NOT_FOUND, "Team not found.")

        if team.status not in (TeamStatus.OPEN.value, TeamStatus.DRAFT.value):
            raise DomainError(
                TEAM_LOCKED,
                f'Team "{team.name}" is {team.status.lower()} and cannot accept new members.',
            )

        event = await self.events.get(team.event_id)
        if event is None or event.year != settings.active_year or not event.is_active:
            raise DomainError(EVENT_NOT_FOUND, "Event not found for the active year.")
        if event.participation_mode != EventParticipationMode.TEAM.value:
            raise DomainError("INVALID_INPUT", "Team event is no longer configured as TEAM.")

        team_service = TeamService(self.session)
        await team_service._check_package_allows(user.id, event)
        await team_service._check_time_clash(user.id, event)

        existing_reg = await self.registrations.get_by_user_and_event(user.id, event.id)
        if existing_reg is not None:
            if existing_reg.team_id == team.id:
                raise DomainError(
                    ALREADY_REGISTERED,
                    f'{user.first_name} is already a member of "{team.name}".',
                )
            other_name = existing_reg.team_name or "another team"
            raise DomainError(
                ALREADY_REGISTERED,
                f"{user.first_name} is already registered for {event.name} ({other_name}).",
            )

        max_size = event.team_max_size or 4
        existing_members = await self.registrations.list_by_team(team.id)
        current_count = max(team.member_count, len(existing_members))
        if current_count >= max_size:
            raise DomainError(
                TEAM_FULL,
                f'Team "{team.name}" is already full ({current_count}/{max_size}).',
            )

        await self.registrations.create(
            user_id=user.id,
            event_id=event.id,
            team_id=team.id,
            member_role=TeamMemberRole.MEMBER.value,
            team_name=team.name,
            team_size=1,
            source=RegistrationSource.ON_SPOT.value,
            station_id=station_id,
            sync_status=RegistrationSyncStatus.APPLIED.value,
            year=settings.active_year,
        )
        new_count = current_count + 1
        team.member_count = new_count
        await self.session.flush()

        final_status = team.status
        if lock_if_full and new_count >= max_size:
            all_regs = await self.registrations.list_by_team(team.id)
            for reg in all_regs:
                reg.team_size = new_count
            await self.session.flush()
            locked = await self.teams.try_lock(team.id, locked_by=station_id)
            if locked:
                final_status = TeamStatus.LOCKED.value
                if event.requires_document_submission:
                    await PaperSubmissionRepository(self.session).get_or_create_for_team(
                        team_id=team.id,
                        event_id=event.id,
                        abstract_deadline=event.submission_deadline,
                    )

        await self._log_operation(
            operation_id=operation_id,
            station_id=station_id,
            operation_type=RegistrationOperationType.TEAM_ADD,
            participant_id=user.id,
            event_name=event.name,
            status=RegistrationSyncStatus.APPLIED,
            processed_at=datetime.now(timezone.utc),
        )

        locked_note = " Team is now full and locked." if final_status == TeamStatus.LOCKED.value else ""
        return {
            "success": True,
            "team_id": str(team.id),
            "team_name": team.name,
            "team_code": team.team_code,
            "event_id": str(event.id),
            "event_name": event.name,
            "member_count": new_count,
            "max_size": max_size,
            "status": final_status,
            "message": f'Added {user.first_name} to "{team.name}" ({new_count}/{max_size}).{locked_note}',
        }

    # ========================================================
    # History
    # ========================================================

    async def list_recent_scans(
        self,
        station_id: str,
        *,
        limit: int = 20,
    ) -> list[dict]:
        """Return recent operation logs for a station."""
        ops = await self.operations.list_by_station(
            station_id, limit=limit
        )
        return [
            {
                "operation_id": op.operation_id,
                "operation_type": op.operation_type,
                "participant_id": op.participant_id,
                "event_name": op.event_name,
                "status": op.status,
                "created_at": op.created_at.isoformat(),
            }
            for op in ops
        ]

    # ========================================================
    # Helpers
    # ========================================================

    async def _resolve_verified_user_from_qr(self, qr_data: str) -> User:
        try:
            payload = decode_qr_payload(qr_data)
        except ValueError as exc:
            raise DomainError("INVALID_QR", str(exc)) from exc

        if payload.get("type") != "USER":
            raise DomainError("INVALID_QR", "Expected a USER QR code.")

        qr_token = payload.get("uid")
        if not qr_token:
            raise DomainError("INVALID_QR", "QR payload missing uid.")

        if payload.get("y") != settings.active_year:
            raise DomainError(
                "WRONG_YEAR",
                f"QR is from {payload.get('y')}, not the current year ({settings.active_year}).",
            )

        user = await self.users.get_by_qr_token(qr_token)
        if user is None:
            raise DomainError(USER_NOT_FOUND, "QR token not recognized.")

        payment = await self._get_payment(user.id)
        if payment is None or payment.status != "VERIFIED" or (
            payment.year is not None and payment.year != settings.active_year
        ):
            raise DomainError(
                "PAYMENT_NOT_VERIFIED",
                "Payment not verified for the current year.",
            )

        return user

    async def _log_operation(
        self,
        *,
        operation_id: str | None,
        station_id: str,
        operation_type: RegistrationOperationType,
        participant_id: UUID | None,
        event_name: str | None,
        status: RegistrationSyncStatus,
        processed_at: datetime,
    ) -> None:
        if not operation_id:
            return
        if await self.operations.operation_exists(operation_id):
            return
        await self.operations.create(
            operation_id=operation_id,
            station_id=station_id,
            operation_type=operation_type.value,
            participant_id=str(participant_id) if participant_id else None,
            event_name=event_name,
            status=status.value,
            processed_at=processed_at,
        )

    async def _get_payment(self, user_id: UUID):
        from shackles.repositories.payment_repo import PaymentRepository
        return await PaymentRepository(self.session).get_by_user_id(user_id)
