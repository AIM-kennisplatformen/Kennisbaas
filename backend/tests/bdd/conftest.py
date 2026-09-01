from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def api_client(backend_state: Any) -> TestClient:
    backend_state.app.add_api_route("/health", lambda: {"status": "ok"}, methods=["GET"])
    with TestClient(backend_state.app) as client:
        yield client


@pytest.fixture
def api_scenario_state() -> dict[str, object]:
    return {}
