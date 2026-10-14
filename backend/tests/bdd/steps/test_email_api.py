from __future__ import annotations

import os
import re
import time

import httpx
from pytest_bdd import given, parsers, scenarios, then, when


scenarios("../features/email.feature")
# Set by scripts/run-test-stack.mjs from the Compose config (PORT_PREFIX aware).
BACKEND_URL = os.environ.get("BACKEND_URL", "http://127.0.0.1:8000")
MAILPIT_URL = os.environ.get("MAILPIT_URL", "http://127.0.0.1:8025")


def _login(email: str, password: str) -> httpx.Response:
    return httpx.post(
        f"{BACKEND_URL}/auth/login",
        json={"email": email, "password": password},
        timeout=10,
    )


def _admin_token() -> str:
    response = _login("admin@example.com", "change-me-admin")
    assert response.status_code == 200
    return str(response.json()["token"])


def _wait_for_message(recipient: str, path: str, timeout: float = 15) -> dict[str, object]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        listing = httpx.get(f"{MAILPIT_URL}/api/v1/messages?limit=50", timeout=5)
        assert listing.is_success
        for summary in listing.json().get("messages", []):
            recipients = {item.get("Address", "").lower() for item in summary.get("To", [])}
            if recipient.lower() not in recipients:
                continue
            detail = httpx.get(f"{MAILPIT_URL}/api/v1/message/{summary['ID']}", timeout=5)
            assert detail.is_success
            message = detail.json()
            if path in str(message.get("Text", "")) or path in str(message.get("HTML", "")):
                return message
        time.sleep(0.2)
    raise AssertionError(f"No current message for {recipient} containing {path}")


def _token_for_path(message: dict[str, object], path: str) -> str:
    escaped = re.escape(path)
    for body_name in ("Text", "HTML"):
        match = re.search(rf"{escaped}\?token=([^\s\"'&<>]+)", str(message.get(body_name, "")))
        if match:
            return match.group(1)
    raise AssertionError(f"Message did not contain a token for {path}")


@given("the users registry is reset to the bootstrap admin")
def reset_registry() -> None:
    token = _admin_token()
    response = httpx.post(
        f"{BACKEND_URL}/auth/test-reset",
        headers={"Authorization": f"Bearer {token}"},
        timeout=15,
    )
    assert response.status_code == 200


@given(parsers.parse('a registered user "{email}" with password "{password}" and name "{name}" exists'))
def registered_user(email: str, password: str, name: str) -> None:
    response = httpx.post(
        f"{BACKEND_URL}/admin/users",
        headers={"Authorization": f"Bearer {_admin_token()}"},
        json={"email": email, "password": password, "name": name},
        timeout=10,
    )
    assert response.status_code == 201


@given("the mailbox is empty")
def empty_mailbox() -> None:
    response = httpx.delete(f"{MAILPIT_URL}/api/v1/messages", timeout=5)
    assert response.is_success


@when(parsers.parse('a password reset is requested for "{email}"'))
def request_reset(email: str, api_scenario_state: dict[str, object]) -> None:
    response = httpx.post(
        f"{BACKEND_URL}/auth/request-password-reset",
        json={"email": email},
        timeout=10,
    )
    assert response.status_code == 200
    api_scenario_state["latest_reset_response"] = response.json()
    api_scenario_state["latest_reset_status"] = response.status_code


@then(parsers.parse('the "{kind}" email is delivered to "{email}"'))
def email_delivered(kind: str, email: str, api_scenario_state: dict[str, object]) -> None:
    path = "/accept-invite" if kind == "invite" else "/reset-password"
    api_scenario_state["message"] = _wait_for_message(email, path)


@when(parsers.parse('the "{kind}" link from the email to "{email}" is captured'))
def capture_email_token(kind: str, email: str, api_scenario_state: dict[str, object]) -> None:
    path = "/accept-invite" if kind == "invite" else "/reset-password"
    message = _wait_for_message(email, path)
    api_scenario_state["captured_token"] = _token_for_path(message, path)


@when(parsers.parse('the backend reset endpoint redeems the captured token with password "{password}"'))
def redeem_reset(password: str, api_scenario_state: dict[str, object]) -> None:
    response = httpx.post(
        f"{BACKEND_URL}/auth/reset-password",
        json={"reset_token": api_scenario_state["captured_token"], "new_password": password},
        timeout=10,
    )
    assert response.status_code == 200


@then(parsers.parse('login with email "{email}" and password "{password}" should be rejected'))
def login_rejected(email: str, password: str) -> None:
    assert _login(email, password).status_code == 401


@then(parsers.parse('login with email "{email}" and password "{password}" should succeed'))
def login_succeeds(email: str, password: str) -> None:
    assert _login(email, password).status_code == 200


@when("the public password-reset response is noted")
def note_reset_response(api_scenario_state: dict[str, object]) -> None:
    api_scenario_state["known_reset_response"] = api_scenario_state["latest_reset_response"]
    api_scenario_state["known_reset_status"] = api_scenario_state["latest_reset_status"]


@then("both public requests should return the same success status and the unknown email should expose no test token")
def reset_responses_match(api_scenario_state: dict[str, object]) -> None:
    assert api_scenario_state["latest_reset_status"] == api_scenario_state["known_reset_status"] == 200
    assert api_scenario_state["latest_reset_response"] == {"reset_token": None}
    assert isinstance(api_scenario_state["known_reset_response"].get("reset_token"), str)


@then(parsers.parse('no email should arrive for "{email}" throughout the normal delivery observation window'))
def no_email_arrives(email: str) -> None:
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        listing = httpx.get(f"{MAILPIT_URL}/api/v1/messages?limit=50", timeout=5)
        assert listing.is_success
        assert all(
            email.lower() not in {item.get("Address", "").lower() for item in message.get("To", [])}
            for message in listing.json().get("messages", [])
        )
        time.sleep(0.2)


@when(parsers.parse('an admin invites a user "{email}" with name "{name}"'))
def admin_invites(email: str, name: str) -> None:
    response = httpx.post(
        f"{BACKEND_URL}/admin/users",
        headers={"Authorization": f"Bearer {_admin_token()}"},
        json={"email": email, "name": name, "invite": True},
        timeout=10,
    )
    assert response.status_code == 201


@when(parsers.parse('the captured invite is accepted with password "{password}"'))
def accept_invite(password: str, api_scenario_state: dict[str, object]) -> None:
    response = httpx.post(
        f"{BACKEND_URL}/auth/accept-invite",
        json={"invite_token": api_scenario_state["captured_token"], "new_password": password},
        timeout=10,
    )
    assert response.status_code == 200
