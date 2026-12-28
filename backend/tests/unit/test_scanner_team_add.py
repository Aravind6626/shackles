"""Unit tests for scanner team listing and add-member-to-existing-team endpoints."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from shackles.api.deps import get_current_user, get_session
from shackles.main import create_app
from shackles.models.enums import RegistrationOperationType, TeamMemberRole, TeamStatus


@pytest.fixture
def test_app():
    return create_app()


@pytest.fixture
def staff_client(test_app, sample_admin, mock_session):
    test_app.dependency_overrides[get_current_user] = lambda: sample_admin
    test_app.dependency_overrides[get_session] = lambda: mock_session
    yield TestClient(test_app)
    test_app.dependency_overrides.clear()


def _scalar_result(value):
    result = MagicMock()
    result.scalar_one_or_none.return_value = value
    result.scalars.return_value.all.return_value = value if isinstance(value, list) else []
    return result


def test_list_scanner_teams_sorts_open_first(staff_client, mock_session, sample_team_event, sample_user):
    open_team = SimpleNamespace(
        id=uuid4(),
        event_id=sample_team_event.id,
        name="Alpha Open",
        team_code="OPEN01",
        join_code="JOIN11",
        status=TeamStatus.OPEN.value,
        member_count=1,
        leader_user_id=sample_user.id,
        members=[
            SimpleNamespace(
                user_id=sample_user.id,
                member_role=TeamMemberRole.LEADER.value,
                user=sample_user,
            )
        ],
    )
    locked_team = SimpleNamespace(
        id=uuid4(),
        event_id=sample_team_event.id,
        name="Aardvark Locked",
        team_code="LOCK01",
        join_code=None,
        status=TeamStatus.LOCKED.value,
        member_count=4,
        leader_user_id=sample_user.id,
        members=[],
    )
    mock_session.execute = AsyncMock(return_value=_scalar_result([locked_team, open_team]))

    with patch(
        "shackles.services.scanner_service.EventRepository.get",
        new=AsyncMock(return_value=sample_team_event),
    ), patch(
        "shackles.services.scanner_service.settings",
        SimpleNamespace(active_year=sample_team_event.year),
    ):
        resp = staff_client.get(f"/api/scanner/teams?event_id={sample_team_event.id}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["event"]["id"] == str(sample_team_event.id)
    assert [t["name"] for t in body["teams"]] == ["Alpha Open", "Aardvark Locked"]
    assert body["teams"][0]["leader_shackles_id"] == sample_user.shackles_id
    assert body["teams"][0]["is_full"] is False
    assert body["teams"][1]["is_full"] is True


def test_list_scanner_teams_rejects_individual_event(staff_client, sample_event):
    with patch(
        "shackles.services.scanner_service.EventRepository.get",
        new=AsyncMock(return_value=sample_event),
    ), patch(
        "shackles.services.scanner_service.settings",
        SimpleNamespace(active_year=sample_event.year),
    ):
        resp = staff_client.get(f"/api/scanner/teams?event_id={sample_event.id}")

    assert resp.status_code == 400
    assert "not a team event" in resp.json()["error"].lower()


def test_add_member_to_team_success_and_autolock(
    staff_client,
    mock_session,
    sample_user,
    sample_payment,
    sample_team_event,
    sample_team,
):
    # Make team 1 slot away from full
    sample_team_event.team_max_size = 2
    sample_team.member_count = 1
    existing_member_reg = SimpleNamespace(user_id=uuid4(), team_size=1)
    mock_session.execute = AsyncMock(return_value=_scalar_result(sample_team))

    op_mock = AsyncMock(return_value=False)
    create_reg_mock = AsyncMock()
    paper_mock = AsyncMock()
    log_op_mock = AsyncMock()

    with patch(
        "shackles.services.scanner_service.settings",
        SimpleNamespace(active_year=sample_team_event.year),
    ), patch(
        "shackles.services.scanner_service.RegistrationOperationRepository.operation_exists",
        new=op_mock,
    ), patch(
        "shackles.services.scanner_service.UserRepository.get",
        new=AsyncMock(return_value=sample_user),
    ), patch(
        "shackles.services.scanner_service.ScannerService._get_payment",
        new=AsyncMock(return_value=sample_payment),
    ), patch(
        "shackles.services.scanner_service.EventRepository.get",
        new=AsyncMock(return_value=sample_team_event),
    ), patch(
        "shackles.services.team_service.TeamService._check_package_allows",
        new=AsyncMock(),
    ), patch(
        "shackles.services.team_service.TeamService._check_time_clash",
        new=AsyncMock(),
    ), patch(
        "shackles.services.scanner_service.EventRegistrationRepository.get_by_user_and_event",
        new=AsyncMock(return_value=None),
    ), patch(
        "shackles.services.scanner_service.EventRegistrationRepository.list_by_team",
        new=AsyncMock(return_value=[existing_member_reg]),
    ), patch(
        "shackles.services.scanner_service.EventRegistrationRepository.create",
        new=create_reg_mock,
    ), patch(
        "shackles.services.scanner_service.TeamRepository.try_lock",
        new=AsyncMock(return_value=True),
    ), patch(
        "shackles.repositories.paper_submission_repo.PaperSubmissionRepository.get_or_create_for_team",
        new=paper_mock,
    ), patch(
        "shackles.services.scanner_service.ScannerService._log_operation",
        new=log_op_mock,
    ):
        resp = staff_client.post(
            "/api/scanner/add-to-team",
            json={
                "team_id": str(sample_team.id),
                "user_id": str(sample_user.id),
                "station_id": "DESK_A",
                "operation_id": "team-add-op-1",
                "lock_if_full": True,
            },
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["member_count"] == 2
    assert body["max_size"] == 2
    assert body["status"] == TeamStatus.LOCKED.value
    create_reg_mock.assert_awaited_once()
    paper_mock.assert_awaited_once()
    assert log_op_mock.await_args.kwargs["operation_type"] == RegistrationOperationType.TEAM_ADD


def test_add_member_to_locked_team_rejected(
    staff_client,
    mock_session,
    sample_user,
    sample_payment,
    sample_team,
):
    sample_team.status = TeamStatus.LOCKED.value
    mock_session.execute = AsyncMock(return_value=_scalar_result(sample_team))

    with patch(
        "shackles.services.scanner_service.settings",
        SimpleNamespace(active_year=sample_payment.year),
    ), patch(
        "shackles.services.scanner_service.RegistrationOperationRepository.operation_exists",
        new=AsyncMock(return_value=False),
    ), patch(
        "shackles.services.scanner_service.UserRepository.get",
        new=AsyncMock(return_value=sample_user),
    ), patch(
        "shackles.services.scanner_service.ScannerService._get_payment",
        new=AsyncMock(return_value=sample_payment),
    ):
        resp = staff_client.post(
            "/api/scanner/add-to-team",
            json={
                "team_id": str(sample_team.id),
                "user_id": str(sample_user.id),
            },
        )

    assert resp.status_code == 400
    assert resp.json()["code"] == "TEAM_LOCKED"


def test_add_member_already_registered_rejected(
    staff_client,
    mock_session,
    sample_user,
    sample_payment,
    sample_team_event,
    sample_team,
):
    mock_session.execute = AsyncMock(return_value=_scalar_result(sample_team))
    existing_reg = SimpleNamespace(team_id=sample_team.id, team_name=sample_team.name)

    with patch(
        "shackles.services.scanner_service.settings",
        SimpleNamespace(active_year=sample_team_event.year),
    ), patch(
        "shackles.services.scanner_service.RegistrationOperationRepository.operation_exists",
        new=AsyncMock(return_value=False),
    ), patch(
        "shackles.services.scanner_service.UserRepository.get",
        new=AsyncMock(return_value=sample_user),
    ), patch(
        "shackles.services.scanner_service.ScannerService._get_payment",
        new=AsyncMock(return_value=sample_payment),
    ), patch(
        "shackles.services.scanner_service.EventRepository.get",
        new=AsyncMock(return_value=sample_team_event),
    ), patch(
        "shackles.services.team_service.TeamService._check_package_allows",
        new=AsyncMock(),
    ), patch(
        "shackles.services.team_service.TeamService._check_time_clash",
        new=AsyncMock(),
    ), patch(
        "shackles.services.scanner_service.EventRegistrationRepository.get_by_user_and_event",
        new=AsyncMock(return_value=existing_reg),
    ):
        resp = staff_client.post(
            "/api/scanner/add-to-team",
            json={
                "team_id": str(sample_team.id),
                "user_id": str(sample_user.id),
            },
        )

    assert resp.status_code == 409
    assert resp.json()["code"] == "ALREADY_REGISTERED"


def test_add_member_idempotent_operation_id(staff_client, sample_team, sample_user):
    with patch(
        "shackles.services.scanner_service.RegistrationOperationRepository.operation_exists",
        new=AsyncMock(return_value=True),
    ):
        resp = staff_client.post(
            "/api/scanner/add-to-team",
            json={
                "team_id": str(sample_team.id),
                "user_id": str(sample_user.id),
                "operation_id": "dup-op-1",
            },
        )

    assert resp.status_code == 200
    assert resp.json()["already_processed"] is True
