"""Register, login, JWT claims, refresh rotation and logout revocation."""

from __future__ import annotations

import uuid

from api_tests.client import ApiClient
from api_tests.contracts import MeResponse, TokenResponse, parse, problem

PASSWORD = "S3cure-pass!"


def _register(api: ApiClient, run_id: str) -> tuple[str, dict, TokenResponse]:
    email = f"auth-{run_id}-{uuid.uuid4().hex[:6]}@example.com"
    payload = {
        "email": email,
        "password": PASSWORD,
        "full_name": "Auth Tester",
        "phone": "+9198" + str(uuid.uuid4().int)[:8],
    }
    response = api.post("/api/v1/auth/register", json=payload, expected=201)
    return email, payload, parse(TokenResponse, response)


def test_register_login_me_and_duplicate_email(api: ApiClient, run_id: str, cleanup) -> None:
    email, payload, tokens = _register(api, run_id)
    assert tokens.token_type == "bearer"
    assert tokens.expires_in > 0
    assert tokens.user.email == email

    client = api.fork(tokens.access_token)
    cleanup.add(client.close)
    cleanup.add(client.post, "/api/v1/auth/logout", expected={200, 401})

    me = parse(MeResponse, client.get("/api/v1/auth/me", expected=200))
    assert me.user.id == tokens.user.id
    assert me.memberships == []

    duplicate = api.post("/api/v1/auth/register", json=payload, expected=409)
    assert problem(duplicate).code == "EMAIL_IN_USE"

    login = api.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        expected=200,
    )
    login_tokens = parse(TokenResponse, login)
    assert login_tokens.user.id == tokens.user.id
    login_client = api.fork(login_tokens.access_token)
    cleanup.add(login_client.close)
    cleanup.add(login_client.post, "/api/v1/auth/logout", expected={200, 401})


def test_auth_and_validation_errors_are_problem_documents(api: ApiClient) -> None:
    unauthorized = api.get("/api/v1/auth/me", expected=401)
    assert problem(unauthorized).status == 401

    invalid = api.post(
        "/api/v1/auth/register",
        json={"email": "not-an-email", "password": "short", "full_name": ""},
        expected=422,
    )
    parsed = problem(invalid)
    assert parsed.code == "VALIDATION_ERROR"
    assert parsed.type.endswith("/validation_error")


def test_refresh_rotates_and_rejects_a_replayed_token(api: ApiClient, run_id: str, cleanup) -> None:
    email = f"refresh-{run_id}-{uuid.uuid4().hex[:6]}@example.com"
    response = api.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "full_name": "Refresh Tester",
            "phone": "+9198" + str(uuid.uuid4().int)[:8],
        },
        expected=201,
    )
    tokens = parse(TokenResponse, response)
    assert "refresh_token" not in response.json()
    first_refresh = response.cookies.get("mystore_refresh")
    assert first_refresh
    set_cookie = response.headers.get("set-cookie", "")
    assert "HttpOnly" in set_cookie

    # No refresh token in the body: the HttpOnly cookie carries it.
    rotated_response = api.post("/api/v1/auth/refresh", json={}, expected=200)
    rotated = parse(TokenResponse, rotated_response)
    assert rotated_response.cookies.get("mystore_refresh") not in (None, first_refresh)

    replay_client = api.fork()
    cleanup.add(replay_client.close)
    replay = replay_client.post(
        "/api/v1/auth/refresh",
        json={},
        headers={"Cookie": f"mystore_refresh={first_refresh}"},
        expected=401,
    )
    assert problem(replay).code == "REFRESH_INVALID"

    client = api.fork(rotated.access_token)
    cleanup.add(client.close)
    cleanup.add(client.post, "/api/v1/auth/logout", expected={200, 401})
    client.get("/api/v1/auth/me", expected=200)


def test_sessions_list_and_sign_out_all(api: ApiClient, run_id: str, cleanup) -> None:
    email, _, tokens = _register(api, run_id)
    client = api.fork(tokens.access_token)
    cleanup.add(client.close)
    cleanup.add(client.post, "/api/v1/auth/logout", expected={200, 401})

    # A second device signs in to the same account.
    second = api.fork()
    cleanup.add(second.close)
    second.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        expected=200,
    )

    listed = client.get("/api/v1/auth/sessions", expected=200).json()
    assert len(listed["sessions"]) >= 2
    assert sum(1 for row in listed["sessions"] if row["current"]) == 1

    other_id = next(row["id"] for row in listed["sessions"] if not row["current"])
    client.delete(f"/api/v1/auth/sessions/{other_id}", expected=200)
    after = client.get("/api/v1/auth/sessions", expected=200).json()
    assert all(row["id"] != other_id for row in after["sessions"])

    client.post("/api/v1/auth/logout-all", expected=200)
    client.get("/api/v1/auth/me", expected=401)


def test_logout_revokes_the_access_token(api: ApiClient, run_id: str) -> None:
    _, _, tokens = _register(api, run_id)
    client = api.fork(tokens.access_token)
    try:
        assert client.post("/api/v1/auth/logout", expected=200).json()["message"]
        client.get("/api/v1/auth/me", expected=401)
    finally:
        client.close()
