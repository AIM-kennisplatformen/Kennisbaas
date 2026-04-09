from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.routers.graph import router as graph_router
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

app.include_router(graph_router, prefix="/teams", tags=["graph"])
