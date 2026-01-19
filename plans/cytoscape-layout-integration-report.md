# Cytoscape Layout Integration Report

## React Flow App - Graph Layout System Analysis

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Architecture Overview](#architecture-overview)
3. [How Cytoscape Layout Integration Works](#how-cytoscape-layout-integration-works)
4. [Current Layout Implementations](#current-layout-implementations)
5. [Data Flow Diagrams](#data-flow-diagrams)
6. [Available Cytoscape Layouts](#available-cytoscape-layouts)
7. [Implementation Guide: Adding a New Layout](#implementation-guide-adding-a-new-layout)
8. [Code Examples](#code-examples)

---

## Executive Summary

The **my-react-flow-app** application demonstrates an elegant integration pattern between two powerful graph libraries:

- **React Flow (@xyflow/react)** - Handles graph visualization and user interaction
- **Cytoscape.js** - Provides sophisticated graph layout algorithms

The key innovation is using Cytoscape in **headless mode** purely for layout computation, then smoothly animating React Flow nodes to the calculated positions. This approach combines the superior layout algorithms of Cytoscape with the React-native rendering and interaction capabilities of React Flow.

### Key Technologies

| Library | Version | Purpose |
|---------|---------|---------|
| @xyflow/react | 12.8.5 | Graph visualization and rendering |
| cytoscape | 3.33.1 | Core layout engine |
| cytoscape-fcose | 2.2.0 | Force-directed layout with compound support |
| cytoscape-cola | 2.5.1 | Constraint-based force-directed layout |
| cytoscape-avsdf | 1.0.0 | Circular/radial layout |

---

## Architecture Overview

The layout system follows a clean separation of concerns with three main layers:

```mermaid
graph TB
    subgraph UI Layer
        A[React Flow Component]
        B[Layout Buttons]
        C[Custom Nodes]
    end
    
    subgraph Hook Layer
        D[useFlowAnimation Hook]
    end
    
    subgraph Layout Layer
        E[cytoscapeLayout.js]
    end
    
    subgraph Cytoscape Engine
        F[Headless Cytoscape Instance]
        G[fCoSE Extension]
        H[Cola Extension]
        I[AVSDF Extension]
    end
    
    B -->|onClick| D
    D -->|calls| E
    E -->|creates| F
    F --> G
    F --> H
    F --> I
    G -->|returns positions| E
    H -->|returns positions| E
    I -->|returns positions| E
    E -->|position map| D
    D -->|animated updates| A
    A --> C
    
    style A fill:#e1f5ff
    style D fill:#ffe1f5
    style E fill:#e1ffe1
    style F fill:#fff5e1
```

### File Structure

```
my-react-flow-app/src/
├── App.jsx                          # Main component, integrates all parts
├── hooks/
│   └── useFlowAnimation.js          # Animation hook with layout functions
└── utils/
    └── cytoscapeLayout.js           # Cytoscape layout wrappers
```

---

## How Cytoscape Layout Integration Works

### The Core Pattern

The integration follows a **compute-then-animate** pattern:

```mermaid
sequenceDiagram
    participant User
    participant App as App Component
    participant Hook as useFlowAnimation
    participant Layout as cytoscapeLayout.js
    participant Cyto as Cytoscape Headless
    participant RF as React Flow
    
    User->>App: Click Layout Button
    App->>Hook: Call layout function<br/>e.g. applyFcosePositions
    
    Note over Hook: Store current positions<br/>as start positions
    
    Hook->>Layout: applyFcoseLayout<br/>nodes, edges, options
    Layout->>Cyto: Create headless instance<br/>with converted elements
    Cyto->>Cyto: Run layout algorithm<br/>synchronously
    Cyto-->>Layout: Layout complete
    Layout->>Layout: Extract node positions<br/>from cy.nodes
    Layout-->>Hook: Return position map<br/>nodeId to x,y
    
    Note over Hook: Start animation loop
    
    loop Every Frame - 60fps
        Hook->>Hook: Calculate eased progress
        Hook->>Hook: Interpolate positions
        Hook->>RF: setNodes with<br/>interpolated positions
        Hook->>RF: setEdges to update<br/>handle positions
        Hook->>RF: setViewport to<br/>pan accordingly
    end
    
    Hook-->>App: Animation complete
    App-->>User: Layout applied
```

### Step-by-Step Process

#### Step 1: Data Conversion

React Flow and Cytoscape use different data formats. The [`reactFlowToCytoscape()`](my-react-flow-app/src/utils/cytoscapeLayout.js:17) function handles conversion:

**React Flow Format:**
```javascript
// Node
{
  id: "node-1",
  position: { x: 100, y: 200 },
  data: { label: "Node 1", width: 160 }
}

// Edge
{
  id: "edge-1",
  source: "node-1",
  target: "node-2"
}
```

**Cytoscape Format:**
```javascript
// Node
{
  group: 'nodes',
  data: { id: "node-1", width: 160, height: 80 },
  position: { x: 100, y: 200 }
}

// Edge
{
  group: 'edges',
  data: { id: "edge-1", source: "node-1", target: "node-2" }
}
```

#### Step 2: Headless Computation

Cytoscape runs in **headless mode** - no DOM rendering, pure computation:

```javascript
const cy = cytoscape({
  headless: true,  // No DOM, just computation
  elements: reactFlowToCytoscape(nodes, edges)
});
```

#### Step 3: Layout Execution

Layouts run **synchronously** with `animate: false`:

```javascript
const layout = cy.layout({
  name: 'fcose',
  animate: false,  // Synchronous execution
  quality: 'proof',
  nodeSeparation: 200,
  // ... other options
});

layout.run();  // Blocks until complete
```

#### Step 4: Position Extraction

After layout completes, positions are extracted:

```javascript
const newPositions = {};
cy.nodes().forEach(node => {
  const pos = node.position();
  newPositions[node.id()] = { x: pos.x, y: pos.y };
});
return newPositions;
```

#### Step 5: Animated Transition

The [`useFlowAnimation`](my-react-flow-app/src/hooks/useFlowAnimation.js:14) hook animates from current to target positions using `requestAnimationFrame`:

```javascript
// Easing function - cubic ease-out
const eased = 1 - Math.pow(1 - progress, 3);

// Interpolate position
const newX = startX + (targetX - startX) * eased;
const newY = startY + (targetY - startY) * eased;
```

---

## Current Layout Implementations

### 1. fCoSE Layout (Force-directed Compound Spring Embedder)

**File:** [`cytoscapeLayout.js:166`](my-react-flow-app/src/utils/cytoscapeLayout.js:166)

**Best For:** General-purpose graphs, preventing node overlaps

```mermaid
graph LR
    subgraph Before fCoSE
        A1((A)) --- B1((B))
        B1 --- C1((C))
        C1 --- D1((D))
        A1 --- D1
    end
    
    subgraph After fCoSE
        A2((A)) --- B2((B))
        B2 --- C2((C))
        C2 --- D2((D))
        A2 --- D2
    end
```

**Key Options:**
| Option | Default | Description |
|--------|---------|-------------|
| `quality` | 'proof' | Layout quality: draft, default, proof |
| `nodeSeparation` | 200 | Minimum distance between nodes |
| `idealEdgeLength` | 300 | Target edge length |
| `nodeRepulsion` | 50000 | Strength of node repulsion |
| `gravity` | 0.05 | Gravitational pull toward center |
| `numIter` | 5000 | Number of iterations |

### 2. Cola Layout (Constraint-based)

**File:** [`cytoscapeLayout.js:118`](my-react-flow-app/src/utils/cytoscapeLayout.js:118)

**Best For:** Clustered graphs, maintaining constraints

**Key Options:**
| Option | Default | Description |
|--------|---------|-------------|
| `edgeLength` | 150 | Default edge length |
| `nodeSpacing` | 90 | Minimum spacing between nodes |
| `maxSimulationTime` | 4000 | Maximum ms for simulation |
| `convergenceThreshold` | 0.01 | When to stop iterating |

### 3. AVSDF Layout (Circular)

**File:** [`cytoscapeLayout.js:64`](my-react-flow-app/src/utils/cytoscapeLayout.js:64)

**Best For:** Smaller graphs, emphasizing symmetry

```mermaid
graph TB
    subgraph AVSDF Circular Layout
        direction TB
        A((Node 1))
        B((Node 2))
        C((Node 3))
        D((Node 4))
        E((Node 5))
        F((Node 6))
    end
```

**Key Options:**
| Option | Default | Description |
|--------|---------|-------------|
| `nodeSeparation` | 120 | Angular separation between nodes |

---

## Data Flow Diagrams

### Complete Layout Data Flow

```mermaid
flowchart TB
    subgraph Input
        RF_NODES[React Flow Nodes<br/>id, position, data]
        RF_EDGES[React Flow Edges<br/>id, source, target]
    end
    
    subgraph Conversion
        CONVERT[reactFlowToCytoscape<br/>function]
    end
    
    subgraph Cytoscape Processing
        CY_CREATE[Create Headless<br/>Cytoscape Instance]
        CY_LAYOUT[Configure Layout<br/>Algorithm]
        CY_RUN[Run Layout<br/>Synchronously]
        CY_EXTRACT[Extract Node<br/>Positions]
    end
    
    subgraph Animation
        START_POS[Store Start<br/>Positions]
        TARGET_POS[Store Target<br/>Positions]
        RAF_LOOP[requestAnimationFrame<br/>Loop]
        EASE[Apply Easing<br/>Function]
        INTERP[Interpolate<br/>Positions]
    end
    
    subgraph Output
        UPDATE_NODES[setNodes<br/>React Flow]
        UPDATE_EDGES[setEdges<br/>React Flow]
        UPDATE_VIEW[setViewport<br/>React Flow]
    end
    
    RF_NODES --> CONVERT
    RF_EDGES --> CONVERT
    CONVERT --> CY_CREATE
    CY_CREATE --> CY_LAYOUT
    CY_LAYOUT --> CY_RUN
    CY_RUN --> CY_EXTRACT
    
    RF_NODES --> START_POS
    CY_EXTRACT --> TARGET_POS
    
    START_POS --> RAF_LOOP
    TARGET_POS --> RAF_LOOP
    RAF_LOOP --> EASE
    EASE --> INTERP
    INTERP --> UPDATE_NODES
    INTERP --> UPDATE_EDGES
    INTERP --> UPDATE_VIEW
    
    UPDATE_NODES --> RAF_LOOP
```

### Animation Frame Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Idle
    
    Idle --> StoreStartPositions: Button Click
    StoreStartPositions --> ComputeLayout: Cytoscape Layout
    ComputeLayout --> StartAnimation: Layout Complete
    
    StartAnimation --> AnimationFrame: requestAnimationFrame
    
    state AnimationFrame {
        [*] --> CalculateProgress
        CalculateProgress --> ApplyEasing
        ApplyEasing --> CheckCompletion
        CheckCompletion --> InterpolatePositions: progress < 1
        CheckCompletion --> [*]: progress >= 1
        InterpolatePositions --> UpdateReactFlow
        UpdateReactFlow --> ScheduleNextFrame
        ScheduleNextFrame --> CalculateProgress: requestAnimationFrame
    }
    
    AnimationFrame --> Idle: Animation Complete
```

---

## Available Cytoscape Layouts

### Built-in Layouts (No Extension Required)

| Layout | Type | Best Use Case |
|--------|------|---------------|
| `grid` | Positional | Organized, uniform node placement |
| `circle` | Circular | Simple ring arrangements |
| `concentric` | Circular | Layered rings by metric |
| `breadthfirst` | Hierarchical | Tree-like structures |
| `cose` | Force-directed | General graphs (basic) |
| `random` | Random | Testing, initial placement |
| `preset` | Manual | Restoring saved positions |
| `null` | None | No automatic positioning |

### Extension Layouts (Require npm Install)

| Layout | Package | Type | Best Use Case |
|--------|---------|------|---------------|
| `fcose` | cytoscape-fcose | Force-directed | General graphs, prevents overlaps |
| `cola` | cytoscape-cola | Constraint-based | Clustered graphs |
| `avsdf` | cytoscape-avsdf | Circular | Smaller symmetric graphs |
| `dagre` | cytoscape-dagre | Hierarchical DAG | Directed acyclic graphs |
| `klay` | cytoscape-klay | Hierarchical | Complex hierarchies |
| `elk` | cytoscape-elk | Hierarchical | Industry-grade hierarchies |
| `cise` | cytoscape-cise | Clustered | Pre-clustered nodes |
| `spread` | cytoscape-spread | Force-directed | Spread nodes apart |

---

## Implementation Guide: Adding a New Layout

This section documents the actual implementation of **Dagre** - a hierarchical layout algorithm ideal for directed graphs and tree structures. The implementation includes two direction variants (top-down and left-right) with constrained edge handles.

### Step 1: Install the Extension

```bash
cd my-react-flow-app
npm install cytoscape-dagre
```

This also installs `dagre` as a peer dependency.

### Step 2: Update cytoscapeLayout.js

Add the import and registration at the top of [`cytoscapeLayout.js`](my-react-flow-app/src/utils/cytoscapeLayout.js:1):

```javascript
import cytoscape from 'cytoscape';
import avsdf from 'cytoscape-avsdf';
import cola from 'cytoscape-cola';
import fcose from 'cytoscape-fcose';
import dagre from 'cytoscape-dagre';  // ADD THIS

// Register the layout extensions
cytoscape.use(avsdf);
cytoscape.use(cola);
cytoscape.use(fcose);
cytoscape.use(dagre);  // ADD THIS
```

Add a new layout function that accepts direction as a parameter:

```javascript
/**
 * Apply dagre layout using cytoscape.js in headless mode
 * Dagre is a hierarchical layout algorithm for directed graphs
 * @param {Array} nodes - React Flow nodes
 * @param {Array} edges - React Flow edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function applyDagreLayout(nodes, edges, options = {}) {
  const cy = cytoscape({
    headless: true,
    elements: reactFlowToCytoscape(nodes, edges)
  });
  
  const layout = cy.layout({
    name: 'dagre',
    animate: false,
    // Direction: TB (top-bottom), LR (left-right), BT, RL
    rankDir: options.rankDir || 'TB',
    // Node separation (horizontal for TB, vertical for LR)
    nodeSep: options.nodeSep || 200,  // Increased to prevent overlap with 160px wide nodes
    edgeSep: options.edgeSep || 10,
    // Rank separation (vertical for TB, horizontal for LR)
    rankSep: options.rankSep || 150,
    ranker: options.ranker || 'network-simplex',
    fit: true,
    padding: options.padding || 30,
    ...options
  });
  
  layout.run();
  
  const newPositions = {};
  cy.nodes().forEach(node => {
    const pos = node.position();
    newPositions[node.id()] = { x: pos.x, y: pos.y };
  });
  
  return newPositions;
}
```

### Step 3: Update useFlowAnimation.js

Import the layout function and create **two separate animation functions** for each direction:

```javascript
import {
  applyAvsdfLayout,
  applyColaLayout,
  applyFcoseLayout,
  applyDagreLayout
} from '../utils/cytoscapeLayout';
```

**Top-to-Bottom (TB) Layout Function:**

```javascript
// Function to apply dagre layout (top-to-bottom) with smooth animation
const applyDagreTBPositions = useCallback(() => {
  if (nodes.length === 0) return;
  
  if (animationFrameRef.current) {
    cancelAnimationFrame(animationFrameRef.current);
  }
  
  setIsAnimating(true);
  const startPositions = nodes.map(node => ({ ...node.position }));
  
  // TB-specific options with increased horizontal spacing
  const newPositions = applyDagreLayout(nodes, edges, {
    rankDir: 'TB',     // Top to bottom
    nodeSep: 200,      // Horizontal separation (increased to prevent overlap)
    rankSep: 150,      // Vertical separation
    ranker: 'network-simplex'
  });
  
  const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
  
  // ... animation loop code ...
  
  // IMPORTANT: Force edges to use top/bottom handles only for TB layout
  setEdges((currentEdges) => {
    return currentEdges.map(edge => ({
      ...edge,
      sourceHandle: 'bottom',      // Source connects from bottom
      targetHandle: 'target-top'   // Target connects at top
    }));
  });
  
  // ... rest of animation code
}, [nodes, edges, setNodes, setEdges, updateEdgePositions, setViewport, getViewport]);
```

**Left-to-Right (LR) Layout Function:**

```javascript
// Function to apply dagre layout (left-to-right) with smooth animation
const applyDagreLRPositions = useCallback(() => {
  if (nodes.length === 0) return;
  
  if (animationFrameRef.current) {
    cancelAnimationFrame(animationFrameRef.current);
  }
  
  setIsAnimating(true);
  const startPositions = nodes.map(node => ({ ...node.position }));
  
  // LR-specific options
  const newPositions = applyDagreLayout(nodes, edges, {
    rankDir: 'LR',     // Left to right
    nodeSep: 80,       // Vertical separation
    rankSep: 200,      // Horizontal separation (wider for LR)
    ranker: 'network-simplex'
  });
  
  const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
  
  // ... animation loop code ...
  
  // IMPORTANT: Force edges to use left/right handles only for LR layout
  setEdges((currentEdges) => {
    return currentEdges.map(edge => ({
      ...edge,
      sourceHandle: 'right',        // Source connects from right
      targetHandle: 'target-left'   // Target connects at left
    }));
  });
  
  // ... rest of animation code
}, [nodes, edges, setNodes, setEdges, updateEdgePositions, setViewport, getViewport]);
```

Update the return statement to export both functions:

```javascript
return {
  randomizePositions,
  applyAvsdfPositions,
  applyColaPositions,
  applyFcosePositions,
  applyDagreTBPositions,   // Top-to-bottom
  applyDagreLRPositions,   // Left-to-right
  stopAnimation,
  isAnimating
};
```

### Step 4: Update App.jsx

Add **layout mode state** to maintain edge handle constraints during node dragging:

```javascript
function FlowContent({ data }) {
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [layoutMode, setLayoutMode] = useState(null); // null, 'dagre-tb', 'dagre-lr'
  // ... other state
```

**Modify updateEdgePositions to respect layout mode:**

```javascript
const updateEdgePositions = useCallback((currentNodes, currentEdges) => {
  const nodeMap = new Map(currentNodes.map(n => [n.id, n]));

  return currentEdges.map((edge) => {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);
    
    if (!sourceNode || !targetNode) return edge;

    // For dagre layouts, use fixed handles based on direction
    if (layoutMode === 'dagre-tb') {
      return {
        ...edge,
        sourceHandle: 'bottom',
        targetHandle: 'target-top',
      };
    } else if (layoutMode === 'dagre-lr') {
      return {
        ...edge,
        sourceHandle: 'right',
        targetHandle: 'target-left',
      };
    }

    // For other layouts, use shortest distance calculation
    const { sourceHandle, targetHandle } = getEdgeHandles(
      sourceNode.position.x, sourceNode.position.y,
      targetNode.position.x, targetNode.position.y,
      160, 80
    );

    return { ...edge, sourceHandle, targetHandle };
  });
}, [layoutMode]);  // Dependency on layoutMode
```

**Handler functions that set layout mode:**

```javascript
// Non-dagre layouts reset the mode
const handleFcoseLayout = useCallback(() => {
  setLayoutMode(null);
  applyFcosePositions();
}, [applyFcosePositions]);

// Dagre TB sets mode to 'dagre-tb'
const handleDagreTBLayout = useCallback(() => {
  setLayoutMode('dagre-tb');
  applyDagreTBPositions();
}, [applyDagreTBPositions]);

// Dagre LR sets mode to 'dagre-lr'
const handleDagreLRLayout = useCallback(() => {
  setLayoutMode('dagre-lr');
  applyDagreLRPositions();
}, [applyDagreLRPositions]);
```

**Add two buttons in the UI:**

```jsx
<Button onClick={handleDagreTBLayout} variant="default" disabled={isAnimating}>
  🌳 {isAnimating ? 'Animating...' : 'Dagre ↓'}
</Button>
<Button onClick={handleDagreLRLayout} variant="default" disabled={isAnimating}>
  🌳 {isAnimating ? 'Animating...' : 'Dagre →'}
</Button>
```

### Step 5: Test the Implementation

Run the development server:

```bash
npm run dev
```

**Verify:**
1. Two Dagre buttons appear: "🌳 Dagre ↓" and "🌳 Dagre →"
2. Dagre ↓ arranges nodes top-to-bottom with edges using bottom→top handles
3. Dagre → arranges nodes left-to-right with edges using right→left handles
4. Nodes don't overlap (200px horizontal spacing for TB, 80px vertical for LR)
5. **When dragging nodes, edges maintain their constrained handles** (not recalculated by shortest distance)
6. Switching to other layouts (fCoSE, Cola, etc.) restores the default handle behavior

### Dagre Layout Options Reference

| Option | TB Default | LR Default | Description |
|--------|------------|------------|-------------|
| `rankDir` | 'TB' | 'LR' | Layout direction |
| `nodeSep` | 200 | 80 | Separation perpendicular to flow |
| `rankSep` | 150 | 200 | Separation along flow direction |
| `ranker` | 'network-simplex' | 'network-simplex' | Ranking algorithm |

### Edge Handle Constraints

| Layout Mode | Source Handle | Target Handle |
|-------------|---------------|---------------|
| `dagre-tb` | bottom | target-top |
| `dagre-lr` | right | target-left |
| Other layouts | (calculated by shortest distance) | (calculated by shortest distance) |

---

## Code Examples

### Layout Function Template

Use this template when adding any new layout:

```javascript
/**
 * Apply [LAYOUTNAME] layout using cytoscape.js in headless mode
 * @param {Array} nodes - React Flow nodes
 * @param {Array} edges - React Flow edges
 * @param {Object} options - Layout options (optional)
 * @returns {Object} Map of node IDs to new positions
 */
export function apply[LayoutName]Layout(nodes, edges, options = {}) {
  const cy = cytoscape({
    headless: true,
    elements: reactFlowToCytoscape(nodes, edges)
  });
  
  const layout = cy.layout({
    name: '[layoutname]',
    animate: false,
    // Add layout-specific options here
    ...options
  });
  
  layout.run();
  
  const newPositions = {};
  cy.nodes().forEach(node => {
    const pos = node.position();
    newPositions[node.id()] = { x: pos.x, y: pos.y };
  });
  
  return newPositions;
}
```

### Animation Function Template

Use this pattern in `useFlowAnimation.js`:

```javascript
const apply[LayoutName]Positions = useCallback(() => {
  if (nodes.length === 0) return;
  
  if (animationFrameRef.current) {
    cancelAnimationFrame(animationFrameRef.current);
  }
  
  setIsAnimating(true);
  
  const startPositions = nodes.map(node => ({ ...node.position }));
  const newPositions = apply[LayoutName]Layout(nodes, edges, { /* options */ });
  const targetPositions = nodes.map(node => newPositions[node.id] || node.position);
  
  const personIndex = nodes.findIndex(n => n.id === 'person');
  const initialViewport = getViewport();
  
  const duration = 1000;
  const startTime = Date.now();
  
  const animate = () => {
    const elapsed = Date.now() - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    
    // ... interpolation and update logic (copy from existing functions)
  };
  
  animationFrameRef.current = requestAnimationFrame(animate);
}, [nodes, edges, setNodes, setEdges, updateEdgePositions, setViewport, getViewport]);
```

---

## Summary

The Cytoscape-React Flow integration in this application provides:

1. **Clean Separation** - Layout computation is isolated in utility functions
2. **Smooth Animations** - 60fps transitions using `requestAnimationFrame`
3. **Easy Extensibility** - Clear pattern for adding new layouts
4. **Optimal Performance** - Headless mode avoids unnecessary DOM operations
5. **Type Safety Ready** - Simple function signatures for TypeScript conversion

To add a new layout:
1. Install the Cytoscape extension package
2. Register the extension with `cytoscape.use()`
3. Create a layout function in `cytoscapeLayout.js`
4. Add an animation function in `useFlowAnimation.js`
5. Wire up the UI button in `App.jsx`

The Dagre layout implementation guide above demonstrates this pattern for hierarchical graph layouts, which complements the existing force-directed (fCoSE, Cola) and circular (AVSDF) layouts.
