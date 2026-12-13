import logging
from contextlib import asynccontextmanager

from starlette.types import ASGIApp, Receive, Scope, Send
from fastapi import FastAPI, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from type_bridge_core import VersionError

from app.config import get_settings
from app.backup.write_fence import WriteFenceMiddleware, application_lifespan_gate
from app.backup.http_server import backup_listener

from app.routers import graph_v2
from app.routers.published_site import legacy_router
from app.routers.published_site import router as published_site_router
from app.routers.admin import router as admin_router
from app.routers.auth import router as auth_router
from app.routers.knowledgebases import router as knowledgebases_router
from app.routers.schema import router as schema_router
from app.routers.teams import router as teams_router
from app.routers.publication import internal_router as publication_internal_router
from app.routers.publication import router as publication_router
from app.services.changes import ChangesRetentionWorker
from app.services.knowledgebase import knowledgebase_service
from app.services.example_data import ensure_example_data
from app.services.graph_subset import graph_subset_service
from app.services.schema_provisioning import SchemaProvisioningError
from app.services.team_membership import team_membership_service
from app.services.typedb import typedb_service
from app.services.user_registry import user_registry_service
from app.services.publication import publication_service


logger = logging.getLogger(__name__)


def _bootstrap_registry() -> None:
    # First-admin bootstrap (AC-7): ensure the users-registry database/schema
    # exist and create the env-configured admin when the registry is empty.
    # TypeDB may not be reachable yet at startup, so failures are logged and the
    # registry is lazily ensured again on the first auth call.
    if get_settings().is_bootstrap_password_default:
        logger.warning(
            "BOOTSTRAP_ADMIN_PASSWORD is set to the insecure default; override it "
            "via the BOOTSTRAP_ADMIN_PASSWORD env var in any real deployment."
        )

    try:
        user_registry_service.ensure_registry()
        # Teams/membership/invitations live in the same registry database (#43);
        # ensure their schema is synced too.
        team_membership_service.ensure_registry()
        # Knowledgebases (#44) also live in the shared registry database.
        knowledgebase_service.ensure_registry()
        graph_subset_service.ensure_registry()
        # Every knowledgebase gets its permanent public address; publishes nothing.
        publication_service.ensure_registry()
        created = user_registry_service.bootstrap_first_admin()
        if created is not None:
            logger.info("Bootstrapped first admin account: %s", created.email)
        # Provision the example workspace before the frontend becomes ready.
        # Doing this once at startup keeps GET /auth/dev-users a cheap read
        # instead of making every login-page visit rebuild the workspace.
        ensure_example_data()
    except Exception:  # noqa: BLE001 - startup must not crash if TypeDB is cold
        logger.warning(
            "Users registry bootstrap deferred (TypeDB not ready); will retry lazily.",
            exc_info=True,
        )


def _initialize_registry() -> None:
    with application_lifespan_gate():
        _bootstrap_registry()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await run_in_threadpool(_initialize_registry)
    retention = ChangesRetentionWorker(knowledgebases=knowledgebase_service, typedb=typedb_service)
    retention.start()
    try:
        async with backup_listener():
            yield
    finally:
        # Joining before closing the driver prevents an in-flight bounded
        # cleanup transaction from outliving its database ownership.
        await run_in_threadpool(retention.stop)
        await run_in_threadpool(typedb_service.close)


settings = get_settings()

app = FastAPI(
    title="Knowledge Graph Persistence API",
    version="0.1.0",
    lifespan=lifespan,
)


@app.exception_handler(VersionError)
@app.exception_handler(SchemaProvisioningError)
async def database_unavailable(_request: Request, exc: Exception) -> JSONResponse:
    logger.error("Database service unavailable", exc_info=(type(exc), exc, exc.__traceback__))
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": "Database services are temporarily unavailable."},
    )

allow_origins = (
    [origin.strip() for origin in settings.allowed_origins.split(",") if origin.strip()]
    if settings.allowed_origins
    else ["*"]
)



@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.get("/health/typedb")
def typedb_health_check():
    is_healthy, detail = typedb_service.health_check()

    if is_healthy:
        return {"status": "ok"}

    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "status": "unhealthy",
            "detail": detail or "TypeDB is not reachable",
        },
    )

app.include_router(auth_router, prefix="/auth", tags=["auth"])
app.include_router(admin_router, prefix="/admin", tags=["admin"])
app.include_router(teams_router, prefix="/registry/teams", tags=["teams"])
app.include_router(
    knowledgebases_router,
    prefix="/registry/knowledgebases",
    tags=["knowledgebases"],
)
app.include_router(publication_router, prefix="/registry/knowledgebases", tags=["publication"])
app.include_router(publication_internal_router, tags=["publication"])
app.include_router(schema_router)
app.include_router(graph_v2.router, tags=["graph-v2"])
app.include_router(legacy_router, tags=["legacy-public"])
app.include_router(published_site_router)


class _PublishedReadsBypassFence:
    """Keep published-site reads outside the backup write fence.

    The published routes and the anonymous directory only read the registry and
    published snapshots, so they stay available while a backup holds the fence.
    Other requests (and every non-read method) still go through the fence.
    """

    def __init__(self, fenced: ASGIApp, unfenced: ASGIApp) -> None:
        self.fenced = fenced
        self.unfenced = unfenced

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] in {"GET", "HEAD", "OPTIONS"}:
            path = scope["path"]
            if path == "/published-sites" or path.startswith("/published/"):
                await self.unfenced(scope, receive, send)
                return
        await self.fenced(scope, receive, send)


# Wrap the error handler too, so unexpected 500 responses retain CORS headers.
# CORS applies to the published routes as well: the signed-out directory
# (`GET /published-sites`) is fetched cross-origin from the editor origin.
app = CORSMiddleware(
    app,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Keep the fence outside CORS too, including preflight short-circuit responses.
app = _PublishedReadsBypassFence(WriteFenceMiddleware(app), app)
