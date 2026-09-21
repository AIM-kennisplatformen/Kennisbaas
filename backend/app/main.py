import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings

from app.routers import graph_v2, public
from app.routers.admin import router as admin_router
from app.routers.auth import router as auth_router
from app.routers.health import router as health_router
from app.routers.knowledgebases import router as knowledgebases_router
from app.routers.schema import router as schema_router
from app.routers.teams import router as teams_router
from app.services.knowledgebase import knowledgebase_service
from app.services.dev_seed import ensure_demo_teams_and_knowledgebases
from app.services.graph_subset import graph_subset_service
from app.services.schema_sync import schema_sync_service
from app.services.team_membership import team_membership_service
from app.services.typedb import typedb_service
from app.services.user_registry import user_registry_service


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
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
        created = user_registry_service.bootstrap_first_admin()
        if created is not None:
            logger.info("Bootstrapped first admin account: %s", created.email)
        # Provision local demo data before the frontend becomes ready. Doing
        # this once at startup keeps GET /auth/dev-users a cheap read instead
        # of making every login-page visit rebuild the demo workspace.
        if get_settings().allow_dev_login:
            ensure_demo_teams_and_knowledgebases()
        # A deploy that adds a type to a model must not leave existing
        # knowledgebase databases behind: re-register the schema of every
        # database that misses a model type (idempotent define, data untouched).
        # GET /health/schema reports whatever this could not repair.
        for entry in schema_sync_service.sync_all_knowledgebases():
            if entry.error is None:
                logger.info(
                    "Synced schema of knowledgebase '%s' (added %s).",
                    entry.slug,
                    entry.missing_types,
                )
    except Exception:  # noqa: BLE001 - startup must not crash if TypeDB is cold
        logger.warning(
            "Users registry bootstrap deferred (TypeDB not ready); will retry lazily.",
            exc_info=True,
        )

    yield
    typedb_service.close()


settings = get_settings()

app = FastAPI(
    title="Knowledge Graph Persistence API",
    version="0.1.0",
    lifespan=lifespan,
)

allow_origins = (
    [origin.strip() for origin in settings.allowed_origins.split(",") if origin.strip()]
    if settings.allowed_origins
    else ["*"]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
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

app.include_router(health_router, tags=["health"])
app.include_router(auth_router, prefix="/auth", tags=["auth"])
app.include_router(admin_router, prefix="/admin", tags=["admin"])
app.include_router(teams_router, prefix="/registry/teams", tags=["teams"])
app.include_router(
    knowledgebases_router,
    prefix="/registry/knowledgebases",
    tags=["knowledgebases"],
)
app.include_router(schema_router)
app.include_router(graph_v2.router, tags=["graph-v2"])
app.include_router(public.router, tags=["public-site"])
