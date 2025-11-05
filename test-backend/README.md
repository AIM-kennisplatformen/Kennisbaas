# Knowledge Graph API Backend

FastAPI backend for chat-based knowledge graph generation and node context retrieval.

## Setup

This project uses `uv` for dependency management. Dependencies are already defined in `pyproject.toml`.

### Install Dependencies

```bash
cd test-backend
uv sync
```

## Running the Server

### Development Mode (with auto-reload)

```bash
uv run fastapi dev app/main.py
```

Or alternatively:

```bash
uv run uvicorn app.main:app --reload
```

The server will start at: `http://localhost:8000`

### Production Mode

```bash
uv run python main.py
```

## API Endpoints

### 1. POST `/chats/{chatId}/messages`

Send a message to a chat session and receive knowledge graph updates.

**Request:**
```json
{
  "message": "Tell me about machine learning"
}
```

**Response:**
```json
{
  "message": "Here's information about machine learning...",
  "nodes": [
    {
      "id": "1",
      "type": "custom",
      "position": {"x": 100, "y": 100},
      "data": {
        "label": "Machine Learning",
        "background": "#E8F5E9",
        "color": "#333",
        "border": "2px solid #4CAF50"
      }
    }
  ],
  "edges": [
    {
      "id": "edge-1",
      "source": "1",
      "target": "2",
      "label": "relates to",
      "type": "default",
      "animated": false
    }
  ],
  "sources": [
    {
      "id": "source-1",
      "title": "Wikipedia: Machine Learning",
      "url": "https://en.wikipedia.org/wiki/Machine_learning",
      "snippet": "Machine learning is a field of study..."
    }
  ],
  "error": null
}
```

### 2. GET `/nodes/{nodeId}/context`

Get contextual information for a specific node.

**Response:**
```json
{
  "message": "Context for node xyz",
  "nodes": [...],
  "edges": [...],
  "sources": [...],
  "error": null
}
```

### 3. GET `/`

Health check endpoint.

**Response:**
```json
{
  "status": "ok",
  "message": "Knowledge Graph API is running",
  "version": "0.1.0"
}
```

## API Documentation

Once the server is running, visit:

- **Swagger UI**: http://localhost:8000/docs
- **ReDoc**: http://localhost:8000/redoc
- **OpenAPI JSON**: http://localhost:8000/openapi.json

## Project Structure

```
test-backend/
├── app/
│   ├── __init__.py       # Package initialization
│   ├── main.py           # FastAPI application and endpoints
│   └── models.py         # Pydantic models for request/response
├── main.py               # Entry point for running the server
├── pyproject.toml        # Project dependencies and metadata
└── README.md             # This file
```

## Data Models

### Node
```python
{
  "id": str,
  "type": str,
  "position": {"x": float, "y": float},
  "data": dict  # Flexible data including label, colors, etc.
}
```

### Edge
```python
{
  "id": str,
  "source": str,
  "target": str,
  "label": str | null,
  "type": str,
  "animated": bool,
  "sourceHandle": str | null,
  "targetHandle": str | null
}
```

### Source
```python
{
  "id": str,
  "title": str,
  "url": str | null,
  "snippet": str | null
}
```

## Development

### Adding New Endpoints

1. Define models in `app/models.py`
2. Add endpoint handlers in `app/main.py`
3. Test with the interactive docs at `/docs`

### CORS Configuration

The API currently allows all origins. For production, update the CORS settings in `app/main.py`:

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://yourdomain.com"],  # Restrict to your domain
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)
```

## TODO

- [ ] Implement actual chat logic for message processing
- [ ] Implement actual context retrieval for nodes
- [ ] Add database integration
- [ ] Add authentication/authorization
- [ ] Add rate limiting
- [ ] Add logging and monitoring
- [ ] Add tests