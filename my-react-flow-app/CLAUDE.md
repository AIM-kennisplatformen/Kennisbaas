# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Development Commands

```bash
npm run dev      # Start dev server (http://localhost:5173)
npm run build    # Production build
npm run preview  # Preview production build
npm run lint     # ESLint check
```

**Prerequisites:** Node.js >= 20.19.0

## Architecture Overview

This is a **React Flow-based Knowledge Graph visualization app** that uses TypeDB as a backend. The architecture separates visualization (React Flow) from layout computation (headless Cytoscape.js).

### Core Data Flow

1. **KnowledgeGraphContext** (`src/contexts/KnowledgeGraphContext.jsx`) - Central state for entities and relationships
2. **App.jsx** - Orchestrates graph state (nodes/edges), selection, and data transformation
3. **useFlowAnimation** hook - Handles animated layout transitions via requestAnimationFrame
4. **Cytoscape (headless)** - Computes layouts without DOM rendering, positions fed to React Flow

### Key Patterns

- **Headless Layout Computation:** Cytoscape.js runs in `utils/cytoscapeLayout.js` purely for position math. React Flow handles all DOM rendering.
- **Animation System:** `useFlowAnimation.js` interpolates positions with cubic ease-out, terminates at <0.5px movement for snap effect.
- **Node Scaling:** CSS transforms (`scale(1.3)`) for selected nodes, NOT dimension changes. Maintains handle accuracy.
- **Wiki Links:** `MarkdownEditor.jsx` (Lexical) parses `[[WikiLinks]]` which trigger graph selection in App.jsx.
- **Distance Highlighting:** BFS algorithm (`graphTraversal.js`) calculates degrees of separation for visual styling.

### Layout Algorithms

Available in `utils/cytoscapeLayout.js`:
- **fCoSE** (default) - Force-directed with collision detection
- **Cola** - Constraint-based force simulation
- **AVSDF** - Circular arrangement

## Project Structure

```
src/
├── App.jsx                       # Main orchestrator
├── database.js                   # TypeDB HTTP driver singleton
├── contexts/
│   └── KnowledgeGraphContext.jsx # Entity/relationship state
├── components/
│   ├── CustomNode.jsx            # Scalable node with drag handles
│   ├── DetailPanel.jsx           # Slide-out wiki viewer
│   ├── MarkdownEditor.jsx        # Lexical editor with WikiLink support
│   ├── TodoDrawer.jsx            # Incomplete nodes tracker
│   └── ui/                       # shadcn/ui components (Radix-based)
├── hooks/
│   ├── useFlowAnimation.js       # Animation loop & layout transitions
│   └── useUnfinishedNodes.js     # Tracks nodes missing required fields
├── utils/
│   ├── cytoscapeLayout.js        # Layout algorithm adapters
│   ├── graphTraversal.js         # BFS for node distance calculation
│   ├── entitySchema.js           # Entity type definitions
│   └── nodeValidation.js         # Required field validation
├── nodes/
│   └── WikiLinkNode.js           # Lexical custom node
├── plugins/
│   └── WikiLinkColorPlugin.js    # Lexical plugin
└── transformers/
    └── WikiLinkTransformer.js    # Lexical markdown transformer
```

## Tech Stack

- **React 19.1** + **Vite 7.1**
- **@xyflow/react 12.8** (React Flow)
- **Cytoscape.js 3.33** (headless) + fcose/cola/avsdf extensions
- **Lexical 0.37** (rich text editor)
- **Tailwind CSS 4.1** (via Vite plugin)
- **Radix UI** (via shadcn/ui components)
- **TypeDB Driver HTTP 3.5**

## Path Alias

`@/` resolves to `src/` (configured in `vite.config.js`)

## Important Implementation Details

- **Edge routing:** `getEdgeHandles()` in App.jsx calculates optimal handle pairs based on shortest distance between scaled node boundaries
- **Viewport calculation:** `calculateViewportForSelection()` computes bounding box of selected node + neighbors for auto-panning
- **Entity updates:** Use `useKnowledgeGraph().updateEntity(id, updates)` to modify entity data
