"""Auth hardening against a live database: HttpOnly refresh cookie, session
management, passkey step-up and Google account-linking guard.

Skipped unless MYSTORE_INTEGRATION=1 and the DATABASE_URL_* variables are set.
"""

from __future__ import annotations

import uuid

import httpx
import pytest

from app.config import get_settings
from app.domains.auth.service import google_login
from app.errors import AppError
from app.main import create_app

pytestmark = pytest.mark.integration

PASSWORD = "S3cure-pass!"


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


async def _register(client: httpx.AsyncClient) -> tuple[str, dict, httpx.Response]:
    suffix = uuid.uuid4().hex[:10]
    email = f"hardening-{suffix}@example.com"
    response = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "full_name": "Hardening Owner",
            "phone": _random_phone(),
        },
    )
    assert response.status_code == 201, response.text
    return email, response.json(), response


@pytest.mark.asyncio
async def test_refresh_cookie_and_session_management() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            email, tokens, response = await _register(client)
            assert "refresh_token" not in tokens
            assert client.cookies.get("mystore_refresh")
            assert "httponly" in response.headers["set-cookie"].lower()

            me = await client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {tokens['access_token']}"},
            )
            assert me.status_code == 200, me.text
            assert me.json()["user"]["has_passkey"] is False

            # Refresh works with the cookie alone, and rotates it.
            first_cookie = client.cookies.get("mystore_refresh")
            refreshed = await client.post("/api/v1/auth/refresh", json={})
            assert refreshed.status_code == 200, refreshed.text
            assert "refresh_token" not in refreshed.json()
            assert client.cookies.get("mystore_refresh") != first_cookie
            access = refreshed.json()["access_token"]
            headers = {"Authorization": f"Bearer {access}"}

            # A second sign-in creates a second session for the same account.
            async with httpx.AsyncClient(
                transport=transport, base_url="http://test"
            ) as second:
                login = await second.post(
                    "/api/v1/auth/login",
                    json={"email": email, "password": PASSWORD},
                )
                assert login.status_code == 200, login.text
                assert "refresh_token" not in login.json()

            sessions = await client.get("/api/v1/auth/sessions", headers=headers)
            assert sessions.status_code == 200, sessions.text
            rows = sessions.json()["sessions"]
            assert len(rows) >= 2
            assert sum(1 for row in rows if row["current"]) == 1

            other_id = next(row["id"] for row in rows if not row["current"])
            removed = await client.delete(
                f"/api/v1/auth/sessions/{other_id}", headers=headers
            )
            assert removed.status_code == 200, removed.text

            all_out = await client.post("/api/v1/auth/logout-all", headers=headers)
            assert all_out.status_code == 200, all_out.text
            after = await client.get("/api/v1/auth/me", headers=headers)
            assert after.status_code == 401


@pytest.mark.asyncio
async def test_google_sign_in_refuses_unverified_email_password_account(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    settings.app_env = "test"
    original_client_id = settings.google_client_id
    settings.google_client_id = "test-google-client-id"
    app = create_app(settings)

    def _fake_verify(token: str, request: object, audience: str) -> dict:
        email = token.split(":", 1)[1]
        return {
            "sub": f"google-sub-{email}",
            "email": email,
            "email_verified": True,
            "name": "Google Owner",
        }

    monkeypatch.setattr(
        "google.oauth2.id_token.verify_oauth2_token", _fake_verify
    )

    try:
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                transport=transport, base_url="http://test"
            ) as client:
                email, tokens, _ = await _register(client)
                with pytest.raises(AppError) as caught:
                    await google_login(
                        app.state.pools.runtime,
                        settings,
                        id_token=f"fake:{email}",
                        device_label="test",
                    )
                assert caught.value.code == "GOOGLE_ACCOUNT_UNVERIFIED"

                # The original account is untouched and still unverified.
                me = await client.get(
                    "/api/v1/auth/me",
                    headers={"Authorization": f"Bearer {tokens['access_token']}"},
                )
                assert me.status_code == 200, me.text
                assert me.json()["user"]["email_verified"] is False

                # A brand-new Google email still signs up and comes verified.
                created = await google_login(
                    app.state.pools.runtime,
                    settings,
                    id_token="fake:brandnew@example.com",
                    device_label="test",
                )
                assert created["user"]["email"] == "brandnew@example.com"
                assert created["user"]["email_verified"] is True
    finally:
        settings.google_client_id = original_client_id
