# My React Flow App - Codebase Analysis

## Table of Contents
1. [Project Overview](#project-overview)
2. [Architecture](#architecture)
3. [Animation System](#animation-system)
4. [Graph Layout](#graph-layout)
5. [Node Selection](#node-selection)
6. [Editor Panel](#editor-panel)
7. [Wiki Links](#wiki-links)
8. [Data Flow](#data-flow)

---

## Project Overview

This is a React-based knowledge graph visualization application built with React Flow (formerly ReactFlow) that displays a music knowledge graph with entities (musicians, bands, songs, genres, instruments) and their relationships. The app features animated layouts, interactive node selection, and an integrated markdown editor with wiki-style linking.

### Key Technologies
- **React 19.1.1** - UI framework
- **@xyflow/react 12.8.5** - Graph visualization library
- **Cytoscape.js 3.33.1** - Graph layout algorithms (fCoSE, Cola, AVSDF)
- **Lexical 0.37.0** - Rich text editing framework
- **Tailwind CSS 4.1.13** - Styling
- **Vite 7.1.7** - Build tool

---

## Architecture

### Component Hierarchy

```mermaid
graph TD
    A[main.jsx] --> B[App.jsx]
    B --> C[ReactFlowProvider]
    C --> D[FlowContent]
    D --> E[ReactFlow]
    D --> F[DetailPanel]
    E --> G[CustomNode]
    F --> H[MarkdownEditor]
    H --> I[WikiLinkNode]
    
    style A fill:#e1f5fe
    style B fill:#fff3e0
    style D fill:#f3e5f5
    style E fill:#e8f5e9
    style F fill:#fff9c4
```

### File Structure

```
src/
├── App.jsx                          # Main application component
├── main.jsx                         # Entry point, data loading
├── components/
│   ├── CustomNode.jsx              # Node component with drag handle
│   ├── DetailPanel.jsx             # Side panel for node details
│   ├── MarkdownEditor.jsx          # Lexical-based editor
│   └── ui/
│       └── button.jsx              # UI button component
├── hooks/
│   └── useFlowAnimation.js         # Animation logic hook
├── nodes/
│   └── WikiLinkNode.js             # Custom Lexical node for wiki links
├── transformers/
│   └── WikiLinkTransformer.js      # Markdown ↔ WikiLink conversion
└── utils/
    ├── cytoscapeLayout.js          # Graph layout algorithms
    └── wikiLoader.js               # Wiki content loading
```

---

## Animation System

### Implementation Overview

The animation system provides smooth transitions when repositioning nodes using different layout algorithms. It's implemented in [`useFlowAnimation.js`](src/hooks/useFlowAnimation.js:1).

### Animation Architecture

```mermaid
sequenceDiagram
    participant User
    participant Button
    participant Hook as useFlowAnimation
    participant RAF as requestAnimationFrame
    participant ReactFlow
    
    User->>Button: Click Layout Button
    Button->>Hook: applyFcosePositions()
    Hook->>Hook: Get current positions
    Hook->>Hook: Calculate target positions
    Hook->>Hook: setIsAnimating(true)
    Hook->>RAF: Start animation loop
    
    loop Every frame
        RAF->>Hook: animate()
        Hook->>Hook: Calculate eased progress
        Hook->>ReactFlow: Update node positions
        Hook->>ReactFlow: Update edge handles
    end
    
    Hook->>Hook: setIsAnimating(false)
```

### Key Features

#### 1. **Easing Function**
The animation uses a cubic ease-out function for smooth deceleration:

```javascript
const eased = 1 - Math.pow(1 - progress, 3);
```

This creates a natural-feeling motion that starts fast and slows down smoothly.

#### 2. **Sub-Pixel Optimization**
The animation stops early when remaining movement is imperceptible:

```javascript
const isEffectivelyComplete = maxRemainingMovement < 0.5;
```

This prevents unnecessary rendering when nodes have essentially reached their target positions.

#### 3. **Viewport Compensation**
During animation, the viewport adjusts to keep a reference node (e.g., "person") in the same screen position:

```javascript
const deltaX = (targetPositions[personIndex].x - startPositions[personIndex].x) * eased;
setViewport({
  x: initialViewport.x - deltaX * initialViewport.zoom,
  y: initialViewport.y - deltaY * initialViewport.zoom,
  zoom: initialViewport.zoom
}, { duration: 0 });
```

#### 4. **Edge Position Updates**
Edges are dynamically repositioned during animation to maintain optimal connections:

```javascript
setEdges((currentEdges) => updateEdgePositions(updatedNodes, currentEdges));
```

### Animation Flow

```mermaid
graph LR
    A[Store Start Positions] --> B[Calculate Target Positions]
    B --> C[Start Animation Timer]
    C --> D[Calculate Eased Progress]
    D --> E[Interpolate Positions]
    E --> F[Update Nodes]
    F --> G[Update Edge Handles]
    G --> H{Complete?}
    H -->|No| D
    H -->|Yes| I[Stop Animation]
    
    style A fill:#e3f2fd
    style I fill:#c8e6c9
```

---

## Graph Layout

### Layout Algorithms

The app supports four layout algorithms through Cytoscape.js:

#### 1. **fCoSE (fast Compound Spring Embedder)**
- **Use case**: High-quality, general-purpose layout
- **Implementation**: [`cytoscapeLayout.js`](src/utils/cytoscapeLayout.js:166)
- **Key parameters**:
  - `quality: 'proof'` - Highest quality
  - `nodeSeparation: 200` - Minimum distance between nodes
  - `idealEdgeLength: 300` - Preferred edge length
  - `nodeRepulsion: 50000` - Strong repulsion to prevent overlaps

#### 2. **Cola (Constraint-based Layout)**
- **Use case**: Respects edge lengths, good for hierarchical graphs
- **Implementation**: [`cytoscapeLayout.js`](src/utils/cytoscapeLayout.js:118)
- **Key parameters**:
  - `edgeLength: 150` - Target edge length
  - `maxSimulationTime: 4000` - Maximum layout time
  - `animate: false` - Runs synchronously

#### 3. **AVSDF (Attractive/repulsive Spring Distance)**
- **Use case**: Fast, simple force-directed layout
- **Implementation**: [`cytoscapeLayout.js`](src/utils/cytoscapeLayout.js:64)
- **Key parameters**:
  - `nodeSeparation: 120` - Minimum node spacing

#### 4. **Random**
- **Use case**: Testing, exploration
- **Implementation**: Random positions within 1500×1500 area

### Layout Process

```mermaid
graph TD
    A[React Flow Nodes/Edges] --> B[Convert to Cytoscape Format]
    B --> C{Which Layout?}
    C -->|fCoSE| D[Apply fCoSE Layout]
    C -->|Cola| E[Apply Cola Layout]
    C -->|AVSDF| F[Apply AVSDF Layout]
    C -->|Random| G[Generate Random Positions]
    D --> H[Extract New Positions]
    E --> H
    F --> H
    G --> H
    H --> I[Animate to New Positions]
    
    style A fill:#e1f5fe
    style H fill:#f3e5f5
    style I fill:#fff3e0
```

### Smart Handle Positioning

The app automatically selects the best connection handles for edges based on node positions:

```javascript
function getEdgeHandles(sourceX, sourceY, targetX, targetY) {
  // Calculate all possible handle pairs
  // Find pair with shortest distance
  return { sourceHandle, targetHandle };
}
```

This ensures edges always connect at the most appropriate side of each node, minimizing edge crossings.

---

## Node Selection

### Selection Behavior

The app implements single-node selection with custom viewport animation:

```mermaid
stateDiagram-v2
    [*] --> NoSelection
    NoSelection --> NodeSelected: Click Node
    NodeSelected --> ViewportAnimating: Trigger Animation
    ViewportAnimating --> NodeSelected: Animation Complete
    NodeSelected --> NoSelection: Click Background/Close
    NodeSelected --> NodeSelected: Click Different Node
    
    note right of ViewportAnimating
        Pan & zoom to center
        selected node in right
        half of screen
    end note
```

### Implementation Details

#### 1. **Selection Detection**
Located in [`App.jsx`](src/App.jsx:223):

```javascript
const selectedChange = selectChanges.find(c => c.selected);
if (selectedChange) {
  const newSelectedNode = nodesSnapshot.find(n => n.id === selectedChange.id);
  setSelectedNode(newSelectedNode);
  // Trigger viewport animation
}
```

#### 2. **Viewport Positioning**
The selected node is positioned in the **center of the right half** of the screen (at 75% of window width):

```javascript
const targetScreenX = windowWidth * 3 / 4;
const targetScreenY = windowHeight / 2;

const newViewportX = targetScreenX - (nodeCenterX * currentViewport.zoom);
const newViewportY = targetScreenY - (nodeCenterY * currentViewport.zoom);

setViewport(
  { x: newViewportX, y: newViewportY, zoom: currentViewport.zoom },
  { duration: 500, easing: (t) => t * (2 - t) }
);
```

This leaves the left half free for the detail panel.

#### 3. **Drag Behavior**
During dragging, selection changes are filtered to prevent unintended deselection:

```javascript
if (isDragOperation) {
  filteredChanges = changes.filter((change) => change.type !== 'select');
}
```

### Node Visual Feedback

Selected nodes receive enhanced styling in [`CustomNode.jsx`](src/components/CustomNode.jsx:11):

```javascript
border: selected
  ? '3px solid #1a73e8'
  : data.border || '1px solid #000',
boxShadow: selected
  ? '0 0 0 2px rgba(26, 115, 232, 0.2), 0 4px 12px rgba(0, 0, 0, 0.15)'
  : data.boxShadow || 'none'
```

---

## Selection Visual Effects

### Overview

When a node is selected, the application applies a sophisticated visual feedback system that uses graph traversal to calculate distances and apply graduated visual effects. This creates an intuitive focus on the selected node and its immediate connections.

```mermaid
graph TD
    A[Node Selected] --> B[BFS Graph Traversal]
    B --> C[Calculate Distances]
    C --> D{Node Distance}
    D -->|0 Selected| E[130% Scale + Bold]
    D -->|1 Adjacent| F[Normal Size + Normal Opacity]
    D -->|>1 Distant| G[Normal Size + 30% Opacity]
    C --> H{Edge Connection}
    H -->|Connected to Selected| I[Marching Ants + Blue]
    H -->|Both Distant| J[Hidden Labels]
    H -->|Other| K[Normal Gray]
    
    style E fill:#4CAF50
    style G fill:#FF9800
    style I fill:#2196F3
```

### Implementation Components

#### 1. **Graph Traversal** ([`graphTraversal.js`](src/utils/graphTraversal.js:1))

Uses Breadth-First Search (BFS) to calculate shortest path distances from the selected node:

```javascript
export function calculateNodeDistances(selectedNodeId, nodes, edges) {
  const distances = new Map();
  const queue = [selectedNodeId];
  distances.set(selectedNodeId, 0);
  
  while (queue.length > 0) {
    const currentId = queue.shift();
    const currentDistance = distances.get(currentId);
    
    // Find all neighbors
    const neighbors = edges
      .filter(edge => edge.source === currentId || edge.target === currentId)
      .map(edge => edge.source === currentId ? edge.target : edge.source)
      .filter(neighborId => !distances.has(neighborId));
    
    // Assign distances to neighbors
    neighbors.forEach(neighborId => {
      distances.set(neighborId, currentDistance + 1);
      queue.push(neighborId);
    });
  }
  
  return distances;
}
```

**Algorithm Characteristics:**
- **Time Complexity**: O(V + E) where V = nodes, E = edges
- **Space Complexity**: O(V) for distance map and queue
- **Guarantees**: Shortest path distance from selected node

#### 2. **Dynamic Node Scaling** ([`CustomNode.jsx`](src/components/CustomNode.jsx:1))

Selected nodes scale to 130% using a dynamic wrapper architecture:

**Wrapper Pattern:**
```javascript
// Calculate scaling
const scale = isSelected ? 1.3 : 1.0;

// Measure content height dynamically
const contentRef = useRef(null);
const [contentHeight, setContentHeight] = useState(80);

useLayoutEffect(() => {
  if (contentRef.current) {
    const height = contentRef.current.offsetHeight;
    setContentHeight(height);
  }
}, [data.label]);

// Wrapper matches visual size
const wrapperWidth = baseWidth * scale;
const wrapperHeight = contentHeight * scale;
```

**Architecture Diagram:**
```
Wrapper (Dynamic Size)
┌────────────────────────────────┐
│  Handles attached here         │
│  ┌─────────────────────────┐  │
│  │  Inner Content          │  │
│  │  (Centered & Scaled)    │  │
│  │  transform: scale(1.3)  │  │
│  └─────────────────────────┘  │
└────────────────────────────────┘
         ↑
    Edge connects here
```

**Why This Works:**
1. **Wrapper size = visual size** → React Flow measures correct dimensions
2. **Handles on wrapper** → Always at visible borders
3. **Inner content scaled** → Smooth CSS transform animation
4. **Height auto-measured** → Adapts to varying content

#### 3. **Edge Updates** ([`App.jsx`](src/App.jsx:223))

React Flow's internal measurements are updated when nodes change scale:

```javascript
useEffect(() => {
  if (selectedNode) {
    const distances = calculateNodeDistances(selectedNode.id, nodes, edges);
    const nodesNeedingUpdate = new Set();
    
    setNodes(currentNodes => {
      const updatedNodes = currentNodes.map(node => {
        const distance = distances.get(node.id) ?? Infinity;
        const previousDistance = node.data.distance ?? null;
        
        // Track scale changes
        const wasSelected = previousDistance === 0;
        const isSelected = distance === 0;
        if (wasSelected !== isSelected) {
          nodesNeedingUpdate.add(node.id);
        }
        
        return { ...node, data: { ...node.data, distance } };
      });
      
      // Force React Flow to recalculate after state propagates
      setTimeout(() => {
        nodesNeedingUpdate.forEach(nodeId => {
          updateNodeInternals(nodeId);
        });
      }, 50);
      
      return updatedNodes;
    });
  }
}, [selectedNode]);
```

**Update Timing:**
- **50ms delay** ensures state has propagated to DOM
- **Selective updates** only for nodes that changed scale
- **Smooth transitions** via CSS (300ms duration)

### Visual Effect Details

#### **Effect 1: Node Scaling**

```javascript
// In CustomNode.jsx
const isSelected = distance === 0;
const scale = isSelected ? 1.3 : 1.0;

// Applied to wrapper
width: baseWidth * scale    // 160px → 208px
height: contentHeight * scale  // Dynamic based on content
```

**Visual Result:**
- Selected node grows 30% larger
- Wrapper size changes to match
- Edges remain connected during animation

#### **Effect 2: Font Weight**

```javascript
const fontWeight = isSelected ? 'bold' : (data.fontWeight || 'normal');
```

**Visual Result:**
- Selected node text becomes bold
- Improves readability and visual hierarchy

#### **Effect 3: Opacity Gradation**

```javascript
const isDistant = distance !== null && distance > 1;
const opacity = isDistant ? 0.3 : 1;
```

**Visual Result:**
- Distance 0 (selected): 100% opacity
- Distance 1 (adjacent): 100% opacity
- Distance >1 (distant): 30% opacity

This creates a clear visual hierarchy focusing attention on the selected node and its immediate neighborhood.

#### **Effect 4: Marching Ants Animation**

```javascript
// In App.jsx edge styling
const isConnected = sourceDistance === 0 || targetDistance === 0;

return {
  ...edge,
  animated: isConnected,  // Enables marching ants
  style: {
    stroke: isConnected ? '#1a73e8' : '#999',
    strokeWidth: isConnected ? 2.5 : 1.5,
  }
};
```

**Visual Result:**
- Connected edges animate with marching ants effect
- Blue color (#1a73e8) for connected edges
- Thicker stroke width (2.5px vs 1.5px)

#### **Effect 5: Hidden Distant Labels**

```javascript
const bothDistant = sourceDistance > 1 && targetDistance > 1;

labelStyle: {
  opacity: bothDistant ? 0 : 1,
},
labelBgStyle: {
  fillOpacity: bothDistant ? 0 : 0.8,
}
```

**Visual Result:**
- Edge labels hidden when both connected nodes are distant
- Reduces visual clutter
- Maintains focus on relevant connections

### Complete Visual Effect Flow

```mermaid
sequenceDiagram
    participant User
    participant App
    participant BFS as Graph Traversal
    participant Nodes
    participant Edges
    participant RF as React Flow
    
    User->>App: Click Node
    App->>BFS: calculateNodeDistances()
    BFS->>BFS: Run BFS algorithm
    BFS->>App: Return distance map
    
    App->>Nodes: Update with distances
    Nodes->>Nodes: Calculate scale (1.0 or 1.3)
    Nodes->>Nodes: Apply opacity (1.0 or 0.3)
    Nodes->>Nodes: Apply font weight
    
    App->>Edges: Update styling
    Edges->>Edges: Marching ants for connected
    Edges->>Edges: Hide labels for distant
    
    App->>RF: updateNodeInternals()
    RF->>RF: Recalculate edge connections
    RF->>User: Display updated graph
```

### Transitions & Timing

All visual effects use coordinated CSS transitions for smooth animations:

```javascript
transition: 'opacity 300ms ease-out,
             font-weight 300ms ease-out,
             transform 300ms ease-out'
```

**Timing Breakdown:**
1. **0ms**: User clicks node
2. **0-50ms**: BFS calculates distances
3. **50ms**: State updates propagate
4. **50-100ms**: updateNodeInternals() called
5. **100-400ms**: CSS transitions animate changes
6. **400ms**: All visual effects complete

### Performance Considerations

**BFS Optimization:**
- Runs only on selection change
- Early termination when all reachable nodes found
- O(V+E) complexity scales well for typical graph sizes

**Update Optimization:**
- Only nodes that change scale trigger updateNodeInternals()
- Batch state updates prevent multiple re-renders
- CSS transitions handled by browser's compositor

**Memory Efficiency:**
- Distance map cleared on deselection
- No persistent animation loops
- useLayoutEffect prevents visual flashing

### File Dependencies

```mermaid
graph LR
    A[App.jsx] --> B[graphTraversal.js]
    A --> C[CustomNode.jsx]
    B --> D[BFS Algorithm]
    C --> E[Dynamic Wrapper]
    C --> F[Visual Styling]
    A --> G[Edge Styling]
    A --> H[updateNodeInternals]
    
    style B fill:#e1f5fe
    style C fill:#fff3e0
    style A fill:#c8e6c9
```

---

## Editor Panel

### Panel Architecture

The [`DetailPanel`](src/components/DetailPanel.jsx:1) component displays node details in a side panel with:
- Animated entrance from node position
- Wiki content display
- Markdown editing capabilities
- Close button

```mermaid
graph TD
    A[Node Selected] --> B[DetailPanel Mounted]
    B --> C[Calculate Initial Position]
    C --> D[Render at Node Position]
    D --> E[Animate to Final Position]
    E --> F[Load Wiki Content]
    F --> G[Render in MarkdownEditor]
    G --> H{User Action}
    H -->|Close| I[Unmount Panel]
    H -->|Click Wiki Link| J[Select New Node]
    J --> B
    
    style A fill:#e1f5fe
    style E fill:#fff3e0
    style G fill:#c8e6c9
```

### Animation Implementation

#### 1. **Initial State Calculation**
The panel starts at the selected node's screen position (before viewport animation):

```javascript
const nodeScreenX = (nodePosition.x + 80) * viewport.zoom + viewport.x;
const nodeScreenY = (nodePosition.y + 40) * viewport.zoom + viewport.y;

const translateX = nodeScreenX - panelCenterX;
const translateY = nodeScreenY - panelCenterY;

return {
  transform: `translate(${translateX}px, ${translateY}px) scale(0.05)`,
  opacity: 0.6,
};
```

#### 2. **CSS Transition**
The panel uses CSS transitions to smoothly grow from the node:

```javascript
className="... transition-all duration-500 ease-out"
```

#### 3. **Content Loading**
Wiki content is loaded asynchronously via [`wikiLoader.js`](src/utils/wikiLoader.js:6):

```javascript
const filename = `${node.id} - ${title}.md`;
const wikiPath = `/knowledge-graph/wiki/${encodeURIComponent(filename)}`;
const response = await fetch(wikiPath);
const content = await response.text();
```

### Panel Layout

```
┌─────────────────────────────────────┐
│  [Title]                         [X]│
│                                     │
│  ┌─────────────────────────────┐   │
│  │                             │   │
│  │   Markdown Editor           │   │
│  │   (Lexical-based)           │   │
│  │                             │   │
│  │   - Wiki link detection     │   │
│  │   - Syntax highlighting     │   │
│  │   - Read-only mode          │   │
│  │                             │   │
│  └─────────────────────────────┘   │
└─────────────────────────────────────┘
```

---

## Wiki Links

### Wiki Link System

The app implements Wikipedia-style wiki links using a custom Lexical node type.

```mermaid
graph LR
    A[Markdown: [[Link]]] --> B[WikiLinkTransformer]
    B --> C[WikiLinkNode]
    C --> D[DOM: span.wiki-link]
    D --> E[Click Handler]
    E --> F[Navigate to Node]
    
    style A fill:#e1f5fe
    style C fill:#fff3e0
    style F fill:#c8e6c9
```

### Implementation Components

#### 1. **WikiLinkNode** ([`WikiLinkNode.js`](src/nodes/WikiLinkNode.js:1))

Custom Lexical node that extends `TextNode`:

```javascript
class WikiLinkNode extends TextNode {
  __target;       // Page to navigate to
  __displayText;  // What user sees (optional)
  
  createDOM(config) {
    const element = super.createDOM(config);
    element.classList.add('wiki-link');
    element.setAttribute('data-wiki-target', this.__target);
    return element;
  }
}
```

#### 2. **WikiLinkTransformer** ([`WikiLinkTransformer.js`](src/transformers/WikiLinkTransformer.js:1))

Handles markdown ↔ Lexical conversion:

**Syntax Support:**
- `[[Link]]` - Simple link (target = display)
- `[[Display Text|Target]]` - Link with custom display text

**Export:**
```javascript
export: (node) => {
  if (displayText && displayText !== target) {
    return `[[${displayText}|${target}]]`;
  }
  return `[[${target}]]`;
}
```

**Import:**
```javascript
importRegExp: /\[\[([^\]]+)\]\]/
```

#### 3. **Link Click Handler** ([`MarkdownEditor.jsx`](src/components/MarkdownEditor.jsx:51))

Intercepts clicks on wiki links and triggers node selection:

```javascript
const handleClick = (event) => {
  if (target.classList.contains('wiki-link')) {
    event.preventDefault();
    const node = $getNearestNodeFromDOMNode(target);
    if ($isWikiLinkNode(node)) {
      const linkTarget = node.getTarget();
      onLinkClick(linkTarget);
    }
  }
};
```

### Wiki Link Flow

```mermaid
sequenceDiagram
    participant MD as Markdown File
    participant Trans as Transformer
    participant Node as WikiLinkNode
    participant DOM
    participant Handler as Click Handler
    participant App
    
    MD->>Trans: [[Luna Rivers]]
    Trans->>Node: Create WikiLinkNode
    Node->>DOM: Render span.wiki-link
    User->>DOM: Click link
    DOM->>Handler: Click event
    Handler->>Node: Get target
    Node->>Handler: "Luna Rivers"
    Handler->>App: onWikiLinkClick("Luna Rivers")
    App->>App: Find matching node
    App->>App: Select node & animate
```

---

## Data Flow

### Application Data Flow

```mermaid
graph TD
    A[knowledge-graph/example-data.json] --> B[main.jsx]
    B --> C[Transform to Nodes/Edges]
    C --> D[App Component]
    D --> E[FlowContent Component]
    E --> F{User Action}
    
    F -->|Select Node| G[Update selectedNode State]
    F -->|Layout Button| H[Trigger Animation]
    F -->|Drag Node| I[Update Node Position]
    
    G --> J[Load Wiki Content]
    J --> K[Display in DetailPanel]
    K --> L[Render in MarkdownEditor]
    
    H --> M[Calculate New Positions]
    M --> N[Animate Nodes]
    N --> O[Update Edge Handles]
    
    I --> O
    
    style A fill:#e1f5fe
    style D fill:#fff3e0
    style K fill:#c8e6c9
```

### State Management

The app uses React hooks for state management:

```javascript
// Main application state
const [nodes, setNodes] = useState([]);          // Graph nodes
const [edges, setEdges] = useState([]);          // Graph edges
const [selectedNode, setSelectedNode] = useState(null);  // Selected node
const [wikiContent, setWikiContent] = useState('');      // Wiki markdown
const [isAnimating, setIsAnimating] = useState(false);   // Animation state
```

### Data Transformation Pipeline

```mermaid
graph LR
    A[JSON Data] --> B[nuggets array]
    A --> C[relationships array]
    
    B --> D[Map to Nodes]
    C --> E[Map to Edges]
    
    D --> F[Add Entity Styles]
    E --> G[Add Edge Labels]
    
    F --> H[Apply Layout]
    G --> H
    
    H --> I[React Flow State]
    
    style A fill:#e1f5fe
    style I fill:#c8e6c9
```

### Entity Type Styling

Different entity types receive distinct visual styles:

```javascript
const getEntityStyle = (type) => {
  switch (type) {
    case 'musician': return { emoji: '👤', color: '#4CAF50', bgColor: '#E8F5E9' };
    case 'band':     return { emoji: '🎸', color: '#FF5722', bgColor: '#FFEBE9' };
    case 'song':     return { emoji: '🎵', color: '#2196F3', bgColor: '#E3F2FD' };
    case 'genre':    return { emoji: '🎼', color: '#9C27B0', bgColor: '#F3E5F5' };
    case 'instrument': return { emoji: '🎹', color: '#FF9800', bgColor: '#FFF3E0' };
    default:         return { emoji: '⭐', color: '#607D8B', bgColor: '#ECEFF1' };
  }
};
```

---

## Key Design Patterns

### 1. **Custom Hook Pattern**
Animation logic is encapsulated in [`useFlowAnimation`](src/hooks/useFlowAnimation.js:1) hook, separating concerns and enabling reuse.

### 2. **Factory Pattern**
Node and edge creation uses factory functions that apply consistent styling and structure.

### 3. **Transformer Pattern**
[`WikiLinkTransformer`](src/transformers/WikiLinkTransformer.js:1) implements bidirectional conversion between markdown and Lexical nodes.

### 4. **Observer Pattern**
React Flow's change callbacks enable reactive updates to node positions and edge handles.

### 5. **Provider Pattern**
[`ReactFlowProvider`](src/App.jsx:485) wraps the application to share React Flow context.

---

## Performance Optimizations

1. **Early Animation Termination**: Stops animation when movement is sub-pixel
2. **RequestAnimationFrame**: Uses browser's optimized rendering loop
3. **Memoized Callbacks**: Uses `useCallback` to prevent unnecessary re-renders
4. **Headless Cytoscape**: Runs layout algorithms without DOM rendering
5. **Batch Updates**: Updates all nodes in single state change

---

## Summary

This codebase demonstrates a well-architected React application with:
- **Smooth animations** using RAF and easing functions
- **Multiple layout algorithms** via Cytoscape.js integration
- **Intelligent node selection** with viewport management
- **Rich text editing** using Lexical framework
- **Custom wiki links** with bidirectional markdown transformation
- **Clean separation of concerns** through hooks and utilities
- **Performance optimization** through early termination and batching

The architecture is modular, maintainable, and extensible, making it easy to add new features or modify existing behavior.