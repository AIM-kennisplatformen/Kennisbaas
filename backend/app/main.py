from contextlib import asynccontextmanager

from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings

from app.routers import graph_v2
from app.routers.auth import router as auth_router
from app.routers.schema import router as schema_router
from app.services.typedb import typedb_service


@asynccontextmanager
async def lifespan(_: FastAPI):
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
def health_check():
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
app.include_router(schema_router)
app.include_router(graph_v2.router, tags=["graph-v2"])
