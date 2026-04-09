from fastapi import APIRouter, HTTPException, Request, Response, status

from app.services.typedb import typedb_service


router = APIRouter()


@router.get("/{team_slug}/ydoc")
def get_ydoc(team_slug: str):
    data = typedb_service.get_ydoc(team_slug)
    if data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No Y.Doc stored")
    return Response(content=data, media_type="application/octet-stream")


@router.put("/{team_slug}/ydoc")
async def put_ydoc(team_slug: str, request: Request):
    body = await request.body()
    if not body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty payload")
    typedb_service.put_ydoc(team_slug, body)
    return {"status": "ok"}
