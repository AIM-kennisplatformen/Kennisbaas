# Flow Project

PoC door Robert H. voor React, Vite, Tailwind, Shadcn/ui, React Flow en TypeDB

Three branches can be of interest:
* **main** - PoC for DEMAND Kennisbaas
* **no-wiki** - Same PoC, but without the wiki-part. Possibly more useful for Kennisplatformen/Studio
* **test-backend** - Contains a python backend for testing the studio frontend

## Main Application

The primary application is located in the [`my-react-flow-app`](my-react-flow-app/) directory. This is an interactive knowledge graph visualization tool built with React Flow.

### Getting Started

To run the React Flow application:

```bash
cd my-react-flow-app
npm install
npm run dev
```

The application will start on `http://localhost:5173` (or the next available port).

### Available Commands

- `npm run dev` - Start the development server
- `npm run build` - Build for production
- `npm run preview` - Preview the production build
- `npm run lint` - Run ESLint

## Project Structure

### my-react-flow-app/

The main React Flow application featuring an interactive graph visualization interface. Built with modern web technologies including React 19, Vite, Tailwind CSS, and Shadcn/ui components. The app visualizes knowledge graphs with custom nodes, supports markdown editing, and includes animated layouts using Cytoscape algorithms. It can load wiki-style data and render it as an interactive network graph.

### backend/

A FastAPI backend providing REST APIs for the knowledge graph. Built with Python 3.13+ and uses TypeDB for graph storage.

#### Prerequisites
- Python 3.13+
- [uv](https://docs.astral.sh/uv/) package manager

#### Getting Started

```bash
cd backend

# Install dependencies (creates .venv automatically)
uv sync

# Run the development server
uv run uvicorn app.main:app --reload
```

The API will be available at `http://localhost:8000`.

#### Available Commands

- `uv sync` - Install/update dependencies from lock file
- `uv sync --dev` - Install with dev dependencies (pytest, etc.)
- `uv run uvicorn app.main:app --reload` - Run development server
- `uv run pytest` - Run tests (after `uv sync --dev`)
- `uv lock` - Update the lock file after changing dependencies

#### TypeBridge dependency

The backend uses [TypeBridge](https://github.com/ds1sqe/type-bridge), a Pythonic ORM for TypeDB. We use our own fork ([AIM-kennisplatformen/type-bridge-fork](https://github.com/AIM-kennisplatformen/type-bridge-fork)) which contains bug fixes on top of the upstream. This is configured in [`backend/pyproject.toml`](backend/pyproject.toml) via the `[tool.uv.sources]` section, which tells `uv` to fetch `type-bridge` from our fork's `master` branch instead of PyPI.

The Rust-based `type-bridge-core` sub-dependency is **not** forked and continues to come from PyPI as a pre-compiled wheel.

**When the fork is updated**, run the following to pull in the latest changes:

```bash
cd backend
uv lock --upgrade-package type-bridge
```

This updates `uv.lock` to point to the latest commit on the fork's `master` branch. Commit the updated `uv.lock` to make the change available to the rest of the team.

### knowledge-graph/

A collection of sample knowledge graph data in markdown format. Contains wiki-style pages for fictional musicians, bands, albums, instruments, and genres. This data serves as example content for the visualization app, demonstrating how entities and relationships can be structured and displayed. The schema and example data files provide templates for creating additional knowledge graph content.


