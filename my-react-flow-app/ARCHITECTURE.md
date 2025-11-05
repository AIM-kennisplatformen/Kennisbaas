# React Flow App - Architecture

## Table of Contents
1. [Project Overview](#project-overview)
2. [Architecture Overview](#architecture-overview)
3. [File Structure](#file-structure)
4. [Animation System](#animation-system)
5. [Graph Layout System](#graph-layout-system)
6. [Node Selection & Highlighting](#node-selection--highlighting)
7. [Component Architecture](#component-architecture)
8. [Data Flow](#data-flow)

---

## Project Overview

This is a **Music Knowledge Graph Visualization** application built with React and React Flow. It displays a graph of musical entities (musicians, bands, songs, genres, instruments) and their relationships.

**Key Technologies:**
- **React 19.1.1** - UI framework
- **@xyflow/react 12.8.5** - Graph visualization library
- **Cytoscape.js 3.33.1** - Graph layout algorithms
- **Tailwind CSS 4.1.13** - Styling
- **Vite 7.1.7** - Build tool

---

## Architecture Overview

The application follows a modular architecture with clear separation of concerns:

```mermaid
graph TB
    A[App.jsx<br/>Main Component] --> B[CustomNode.jsx<br/>Node Renderer]
    A --> C[useFlowAnimation.js<br/>Animation Hook]
    A --> D[cytoscapeLayout.js<br/>Layout Algorithms]
    A --> E[graphTraversal.js<br/>BFS Distance Calculation]
    
    C --> D
    A --> F[ReactFlow Provider<br/>State Management]
    
    style A fill:#e1f5ff
    style C fill:#ffe1e1
    style D fill:#e1ffe1
    style B fill:#fff5e1
    style E fill:#f5e1ff
```

---

## File Structure

```
my-react-flow-app/
├── src/
│   ├── App.jsx                    # Main application component
│   ├── App.css                    # Global styles (edge transitions)
│   ├── main.jsx                   # Entry point
│   ├── index.css                  # Tailwind base styles
│   │
│   ├── components/
│   │   ├── CustomNode.jsx         # Custom node component with scaling
│   │   └── ui/
│   │       └── button.jsx         # UI button component
│   │
│   ├── hooks/
│   │   └── useFlowAnimation.js    # Animation hook (4 layout functions)
│   │
│   ├── utils/
│   │   ├── cytoscapeLayout.js     # Layout algorithm wrappers
│   │   └── graphTraversal.js      # BFS for distance calculation
│   │
│   └── database.js                # TypeDB integration (not shown)
│
├── vite.config.js                 # Build configuration
├── package.json                   # Dependencies
└── tailwind.config.js             # Tailwind configuration
```

---

## Animation System

### Overview

The animation system uses **requestAnimationFrame** for smooth 60fps animations when repositioning nodes. All animations follow the same pattern with easing functions.

### Animation Architecture

```mermaid
sequenceDiagram
    participant User
    participant App
    participant Hook as useFlowAnimation
    participant RAF as requestAnimationFrame
    participant ReactFlow
    
    User->>App: Click Layout Button
    App->>Hook: Call layout function
    Hook->>Hook: Store start positions
    Hook->>Hook: Calculate target positions<br/>(via Cytoscape)
    Hook->>RAF: Start animation loop
    
    loop Every Frame (60fps)
        RAF->>Hook: Callback
        Hook->>Hook: Calculate eased progress
        Hook->>Hook: Interpolate positions
        Hook->>ReactFlow: Update node positions
        Hook->>ReactFlow: Update edge connections
        Hook->>ReactFlow: Pan viewport (optional)
    end
    
    Hook->>App: Animation complete
    App->>User: Layout applied
```

### Key Components

#### 1. Animation Hook Structure

The [`useFlowAnimation.js`](my-react-flow-app/src/hooks/useFlowAnimation.js:1) hook provides four animation functions:

```javascript
{
  randomizePositions,      // Random layout
  applyAvsdfPositions,     // AVSDF layout
  applyColaPositions,      // Cola layout  
  applyFcosePositions,     // fCoSE layout
  stopAnimation,           // Cancel animation
  isAnimating             // Animation state
}
```

#### 2. Animation Loop Pattern

All layout animations follow this pattern:

```mermaid
graph LR
    A[Start] --> B[Store Start Positions]
    B --> C[Calculate Target Positions<br/>Cytoscape Layout]
    C --> D[Start Animation Loop]
    D --> E{Progress < 1<br/>AND<br/>Movement > 0.5px?}
    E -->|Yes| F[Calculate Eased Progress]
    F --> G[Interpolate Positions]
    G --> H[Update Nodes & Edges]
    H --> I[Pan Viewport if needed]
    I --> D
    E -->|No| J[Set Final Positions]
    J --> K[End Animation]
    
    style A fill:#e1ffe1
    style K fill:#ffe1e1
    style E fill:#fff5e1
```

#### 3. Easing Function

Uses **cubic ease-out** for smooth deceleration:

```javascript
const eased = 1 - Math.pow(1 - progress, 3);
```

This creates a fast start with smooth stopping, natural for UI animations.

#### 4. Early Termination Optimization

Animations terminate early when remaining movement is sub-pixel (<0.5px):

```javascript
// Check if remaining movement is negligible
let maxRemainingMovement = 0;
for (let i = 0; i < startPositions.length; i++) {
    const remainingX = Math.abs((targetPositions[i].x - startPositions[i].x) * (1 - eased));
    const remainingY = Math.abs((targetPositions[i].y - startPositions[i].y) * (1 - eased));
    maxRemainingMovement = Math.max(maxRemainingMovement, remainingX, remainingY);
}

const isEffectivelyComplete = maxRemainingMovement < 0.5;
```

This prevents unnecessary animation frames and improves performance.

---

## Graph Layout System

### Layout Algorithms

The app uses **Cytoscape.js** headless mode to compute layouts, then animates the transitions:

```mermaid
graph TB
    A[React Flow Nodes/Edges] --> B[Convert to Cytoscape Format]
    B --> C[Create Headless Cytoscape Instance]
    C --> D{Layout Algorithm}
    
    D --> E[fCoSE<br/>Force-directed]
    D --> F[Cola<br/>Constraint-based]
    D --> G[AVSDF<br/>Circular]
    D --> H[Random<br/>Scattered]
    
    E --> I[Calculate Positions<br/>Synchronously]
    F --> I
    G --> I
    H --> I
    
    I --> J[Extract New Positions]
    J --> K[Animate Transition<br/>in React Flow]
    
    style E fill:#e1f5ff
    style F fill:#ffe1f5
    style G fill:#f5ffe1
    style H fill:#ffe1e1
```

### Layout Implementation Details

#### 1. Data Conversion

[`cytoscapeLayout.js`](my-react-flow-app/src/utils/cytoscapeLayout.js:17) converts React Flow format to Cytoscape format:

```javascript
function reactFlowToCytoscape(nodes, edges, includeNodeSize = false) {
  // Converts nodes with optional width/height
  // Converts edges with source/target IDs
  // Returns Cytoscape elements array
}
```

#### 2. fCoSE Layout (Default)

**Force-directed layout** with collision detection:

```javascript
applyFcoseLayout(nodes, edges, {
  quality: 'proof',              // Highest quality
  nodeSeparation: 200,           // Min separation
  idealEdgeLength: 300,          // Target edge length
  nodeRepulsion: 50000,          // Strong repulsion
  gravity: 0.05,                 // Low gravity
  numIter: 5000,                 // Many iterations
  tile: true                     // Prevent overlaps
})
```

**Best for:** General graphs, prevents node overlaps

#### 3. Cola Layout

**Constraint-based layout** with force simulation:

```javascript
applyColaLayout(nodes, edges, {
  edgeLength: 150,
  nodeSpacing: 90,
  maxSimulationTime: 4000,
  animate: false                 // Run synchronously
})
```

**Best for:** Clustered graphs, respects constraints

#### 4. AVSDF Layout

**Circular layout** algorithm:

```javascript
applyAvsdfLayout(nodes, edges, {
  nodeSeparation: 120,
  animate: false
})
```

**Best for:** Smaller graphs, emphasizing symmetry

---

## Node Selection & Highlighting

### Selection System Architecture

```mermaid
graph TB
    A[User Clicks Node] --> B[onNodesChange Handler]
    B --> C[Detect Selection Change]
    C --> D[Update selectedNode State]
    D --> E[Trigger useEffect]
    E --> F[Calculate Distances<br/>BFS Algorithm]
    F --> G[Update Node Data<br/>with Distance Info]
    G --> H[Re-render Nodes]
    H --> I{Distance Value}
    
    I -->|0| J[Selected Node<br/>Scale 1.3x<br/>Bold text]
    I -->|1| K[Direct Neighbors<br/>Normal style]
    I -->|>1| L[Distant Nodes<br/>Muted colors]
    
    I --> M[Update Edge Styles]
    M -->|Connected to<br/>Selected| N[Blue, Animated<br/>Thicker line]
    M -->|Both Distant| O[Tomato color<br/>Hidden labels]
    M -->|Other| P[Gray, Normal]
    
    style J fill:#e1f5ff
    style L fill:#ffe1e1
    style N fill:#e1ffe1
```

### Distance Calculation (BFS)

[`graphTraversal.js`](my-react-flow-app/src/utils/graphTraversal.js:8) implements **Breadth-First Search**:

```mermaid
graph LR
    A[Selected Node<br/>Distance = 0] --> B1[Neighbor 1<br/>Distance = 1]
    A --> B2[Neighbor 2<br/>Distance = 1]
    A --> B3[Neighbor 3<br/>Distance = 1]
    
    B1 --> C1[Node<br/>Distance = 2]
    B2 --> C2[Node<br/>Distance = 2]
    B3 --> C3[Node<br/>Distance = 2]
    
    C1 --> D1[Node<br/>Distance = 3]
    
    style A fill:#4CAF50,color:#fff
    style B1 fill:#8BC34A
    style B2 fill:#8BC34A
    style B3 fill:#8BC34A
    style C1 fill:#CDDC39
    style C2 fill:#CDDC39
    style C3 fill:#CDDC39
    style D1 fill:#FFC107
```

**Algorithm:**
1. Build adjacency list (undirected graph)
2. Initialize queue with selected node (distance 0)
3. BFS traverse, incrementing distance
4. Mark unreachable nodes as Infinity

### Visual States

```mermaid
stateDiagram-v2
    [*] --> Normal: No Selection
    Normal --> Selected: Click Node
    Normal --> DirectNeighbor: Neighbor of Selected
    Normal --> Distant: Distance > 1
    
    Selected --> Normal: Deselect
    DirectNeighbor --> Normal: Deselect
    Distant --> Normal: Deselect
    
    note right of Selected
        Scale: 1.3x
        Font: Bold
        Z-index: 1000
        Border: Blue 3px
    end note
    
    note right of DirectNeighbor
        Scale: 1.0x
        Font: Normal
        Colors: Default
    end note
    
    note right of Distant
        Scale: 1.0x
        Text: Muted (tomato)
        Background: Light tomato
    end note
```

### Edge Styling Rules

Edges change based on connected node distances:

```javascript
// Connected to selected node (distance 0)
isConnected = sourceDistance === 0 || targetDistance === 0
→ Blue color, animated, thicker (2.5px)

// Both nodes distant (distance > 1)
bothDistant = sourceDistance > 1 && targetDistance > 1
→ Tomato color, hidden labels

// Default
→ Gray color, normal width (1.5px)
```

---

## Component Architecture

### CustomNode Component

[`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx:1) implements a scalable node with fixed-width wrapper:

```mermaid
graph TB
    A[Wrapper Div<br/>Changes size with scale] --> B[Inner Content Div<br/>Fixed size, CSS scaled]
    
    B --> C[Drag Handle<br/>Fixed width 24px<br/>Visual grip indicator]
    B --> D[Content Area<br/>Flexible width<br/>Node label display]
    
    A --> E[8 Connection Handles<br/>top, right, bottom, left<br/>+ target versions]
    
    style A fill:#e1f5ff
    style B fill:#fff5e1
    style C fill:#ffe1e1
    style D fill:#e1ffe1
```

**Key Features:**
1. **CSS Transform Scaling** - Content scaled via `transform: scale()` centered
2. **Wrapper Size Adjustment** - Wrapper dimensions update to match scaled content
3. **Distance-based Styling** - Colors and weights change based on graph distance
4. **Smooth Transitions** - 300ms ease-out for all visual changes
5. **Smart Handle Positioning** - 8 handles (4 source + 4 target) for optimal edge routing

**Scaling Mechanism:**

```javascript
// Selected nodes scale to 130%
const scale = isSelected ? 1.3 : 1.0;

// Wrapper size matches visual size
const wrapperWidth = baseWidth * scale;
const wrapperHeight = contentHeight * scale;

// Inner content uses CSS transform
transform: `translate(-50%, -50%) scale(${scale})`
```

This approach:
- ✅ Keeps handle positions accurate
- ✅ Smooth transitions via CSS
- ✅ Edges connect to correct positions
- ✅ No React Flow position recalculation needed

---

## Data Flow

### Complete Data Flow Diagram

```mermaid
graph TB
    A[TypeDB Database] --> B[Load Data<br/>allNodes + allEdges]
    B --> C[App Component<br/>Initial Render]
    
    C --> D[Convert to React Flow Format]
    D --> E[Apply fCoSE Layout<br/>Initial Positions]
    E --> F[Set Initial State<br/>nodes + edges]
    
    F --> G[ReactFlow Component<br/>Renders Graph]
    
    G --> H{User Interaction}
    
    H -->|Click Node| I[Selection Handler]
    I --> J[Calculate BFS Distances]
    J --> K[Update Node/Edge Styles]
    K --> L[Pan Viewport to Center]
    
    H -->|Click Layout Button| M[Animation Hook]
    M --> N[Compute New Layout<br/>Cytoscape]
    N --> O[Animate Transition<br/>requestAnimationFrame]
    O --> P[Update Positions<br/>Every Frame]
    
    H -->|Drag Node| Q[onNodesChange]
    Q --> R[Update Node Position]
    R --> S[Recalculate Edge Handles]
    
    K --> G
    P --> G
    S --> G
    
    style A fill:#e1f5ff
    style G fill:#ffe1e1
    style J fill:#f5e1ff
    style N fill:#e1ffe1
```

### State Management

```mermaid
graph LR
    A[App State] --> B[nodes<br/>Array of node objects]
    A --> C[edges<br/>Array of edge objects]
    A --> D[selectedNode<br/>Currently selected node]
    A --> E[draggingNodeId<br/>Node being dragged]
    
    F[Animation Hook State] --> G[isAnimating<br/>Boolean flag]
    F --> H[animationFrameRef<br/>RAF reference]
    
    I[CustomNode State] --> J[contentHeight<br/>Measured height]
    
    style A fill:#e1f5ff
    style F fill:#ffe1f5
    style I fill:#f5ffe1
```

### Event Flow

```mermaid
sequenceDiagram
    participant User
    participant ReactFlow
    participant App
    participant Hook
    participant CustomNode
    
    User->>ReactFlow: Click Node
    ReactFlow->>App: onNodesChange(selectChange)
    App->>App: Update selectedNode
    App->>App: Calculate BFS distances
    App->>App: Update node data
    App->>CustomNode: Re-render with distance
    CustomNode->>CustomNode: Scale + style change
    App->>ReactFlow: setViewport (pan)
    ReactFlow->>User: Smooth pan to center
    
    User->>ReactFlow: Click Layout Button
    ReactFlow->>App: Button onClick
    App->>Hook: applyFcosePositions()
    Hook->>Hook: Compute layout
    Hook->>Hook: Start RAF loop
    loop Every Frame
        Hook->>App: Update node positions
        App->>ReactFlow: Render new positions
        ReactFlow->>User: Visual feedback
    end
    Hook->>App: Animation complete
```

---

## Key Implementation Details

### 1. Smart Edge Handle Selection

[`App.jsx`](my-react-flow-app/src/App.jsx:12) calculates optimal connection points:

```javascript
function getEdgeHandles(sourceX, sourceY, targetX, targetY) {
  // Defines 4x4 = 16 possible handle pairs
  // Calculates Euclidean distance for each pair
  // Returns pair with minimum distance
}
```

This ensures edges always take the shortest path between nodes.

### 2. Viewport Panning During Animation

When layouts change, viewport pans to keep focus node visible:

```javascript
// Calculate node movement delta
const deltaX = (targetPos.x - startPos.x) * eased;
const deltaY = (targetPos.y - startPos.y) * eased;

// Compensate viewport position
setViewport({
  x: initialViewport.x - deltaX * zoom,
  y: initialViewport.y - deltaY * zoom,
  zoom: initialViewport.zoom
});
```

### 3. Node Measurement System

CustomNode measures its own content height:

```javascript
useLayoutEffect(() => {
  if (contentRef.current) {
    const height = contentRef.current.offsetHeight;
    setContentHeight(height);
  }
}, [data.label]);
```

This enables accurate scaling and handle positioning.

### 4. Selection State Preservation During Drag

```javascript
// Detect drag operation
const isDragOperation = draggingNodeId || 
                        (hasPositionChanges && selectChanges.length > 0);

// Filter out selection changes during drag
if (isDragOperation) {
  filteredChanges = changes.filter(change => change.type !== 'select');
}
```

Prevents accidental deselection when dragging nodes.

---

## Performance Optimizations

### 1. Sub-pixel Animation Termination
Animations end early when movement falls below 0.5 pixels, eliminating unnecessary frames.

### 2. Batch State Updates
All node positions updated in single `setNodes()` call, minimizing re-renders.

### 3. CSS Transitions for Visual States
Node scaling and color changes use CSS transitions (300ms) instead of React state updates.

### 4. Headless Cytoscape
Layout computations run in headless mode (no DOM), purely computational.

### 5. Memoized Callbacks
All event handlers use `useCallback` to prevent unnecessary re-renders.

### 6. Smart Edge Updates
Edges only recalculate handles when node positions actually change.

---

## Styling Architecture

### CSS Variable System

```css
:root {
  --distant-node-text-color: #ff6347;      /* Tomato */
  --distant-node-background-color: #fff5f0; /* Light tomato */
  --distant-edge-color: #ff6347;            /* Tomato */
}
```

### Transition Strategy

```css
/* Edges animate stroke changes */
.react-flow__edge-path {
  transition: stroke 300ms ease-out, 
              stroke-width 300ms ease-out;
}

/* Nodes use CSS transforms */
.custom-node {
  transition: transform 300ms ease-out,
              color 300ms ease-out,
              font-weight 300ms ease-out;
}
```

---

## Summary

This React Flow application demonstrates several advanced patterns:

1. **Smooth Animations** - RAF-based interpolation with easing
2. **Multiple Layout Algorithms** - Cytoscape.js integration
3. **Smart Visual Feedback** - BFS-based distance highlighting
4. **Optimized Rendering** - CSS transforms, batch updates
5. **Flexible Architecture** - Modular hooks and utilities

The codebase is well-organized with clear separation between:
- **Layout computation** (Cytoscape)
- **Animation orchestration** (useFlowAnimation hook)
- **Visual rendering** (CustomNode component)
- **Graph algorithms** (BFS traversal)

This architecture enables smooth 60fps animations while maintaining clean, maintainable code.