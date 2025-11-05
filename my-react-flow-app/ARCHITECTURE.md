# React Flow Knowledge Graph Application - Architecture Documentation

## Overview

This is a React-based knowledge graph visualization application that displays entities and their relationships using React Flow. The application features smooth animations, multiple graph layout algorithms, an integrated markdown editor with wiki-style linking, and sophisticated interaction patterns.

## Technology Stack

- **React 19.1.1** - UI framework
- **@xyflow/react 12.8.5** - Graph visualization library
- **Cytoscape.js 3.33.1** - Graph layout computation (headless)
  - cytoscape-fcose - Force-directed layout (fCoSE algorithm)
  - cytoscape-cola - Constraint-based layout
  - cytoscape-avsdf - Circular/radial layout
- **Lexical 0.37.0** - Rich text editor framework
- **Tailwind CSS 4.1.13** - Styling
- **Vite 7.1.7** - Build tool

## Project Structure

```
my-react-flow-app/
├── src/
│   ├── App.jsx                          # Main application component
│   ├── main.jsx                         # Entry point
│   ├── components/
│   │   ├── CustomNode.jsx               # Custom node renderer
│   │   ├── DetailPanel.jsx              # Slide-in detail panel
│   │   ├── MarkdownEditor.jsx           # Lexical-based editor
│   │   └── ui/
│   │       └── button.jsx               # UI button component
│   ├── hooks/
│   │   └── useFlowAnimation.js          # Animation logic hook
│   ├── nodes/
│   │   └── WikiLinkNode.js              # Lexical wiki link node
│   ├── transformers/
│   │   └── WikiLinkTransformer.js       # Markdown transformer
│   ├── utils/
│   │   ├── cytoscapeLayout.js           # Layout algorithms
│   │   ├── graphTraversal.js            # BFS distance calculation
│   │   └── wikiLoader.js                # Wiki content loader
│   └── index.css                        # Global styles
└── public/
    └── knowledge-graph/
        └── wiki/                        # Markdown wiki pages
```

## Architecture Overview

```mermaid
graph TB
    Main[main.jsx] --> App[App.jsx]
    App --> ReactFlowProvider[ReactFlowProvider]
    ReactFlowProvider --> FlowContent[FlowContent Component]
    
    FlowContent --> ReactFlow[ReactFlow Canvas]
    FlowContent --> DetailPanel[DetailPanel]
    FlowContent --> Toolbar[Layout Control Toolbar]
    
    ReactFlow --> CustomNode[CustomNode Components]
    DetailPanel --> MarkdownEditor[MarkdownEditor]
    
    FlowContent --> useFlowAnimation[useFlowAnimation Hook]
    useFlowAnimation --> CytoscapeLayout[cytoscapeLayout.js]
    
    MarkdownEditor --> WikiLinkNode[WikiLinkNode]
    MarkdownEditor --> WikiTransformer[WikiLinkTransformer]
    
    FlowContent --> GraphTraversal[graphTraversal.js]
    DetailPanel --> WikiLoader[wikiLoader.js]
    
    style FlowContent fill:#e1f5ff
    style useFlowAnimation fill:#fff4e1
    style CytoscapeLayout fill:#ffe1f5
```

## Core Components

### 1. App.jsx - Main Application

**Responsibilities:**
- Data management (nodes and edges state)
- Node selection and viewport control
- Layout algorithm coordination
- Event handling and user interactions

**Key State:**
```javascript
const [nodes, setNodes] = useState([])      // React Flow nodes
const [edges, setEdges] = useState([])      // React Flow edges
const [selectedNode, setSelectedNode]       // Currently selected node
const [wikiContent, setWikiContent]         // Wiki markdown content
const [draggingNodeId, setDraggingNodeId]   // Track drag operations
```

**Data Flow:**

```mermaid
sequenceDiagram
    participant KG as Knowledge Graph Data
    participant App as App.jsx
    participant RF as React Flow
    participant Cyto as Cytoscape
    
    KG->>App: allNodes, allEdges
    App->>App: Convert to React Flow format
    App->>Cyto: Calculate fCoSE layout
    Cyto-->>App: Return positions
    App->>RF: Set nodes with positions
    RF->>App: User selects node
    App->>App: Calculate distances (BFS)
    App->>RF: Update node styling
    App->>App: Animate viewport
```

### 2. CustomNode.jsx - Node Rendering

**Features:**
- Dynamic scaling (130% for selected nodes)
- 8-directional connection handles (top, right, bottom, left × source/target)
- Distance-based styling (distant nodes fade)
- Drag handle with hover animation
- CSS-based transitions

**Scaling Strategy:**
```javascript
// Fixed content size with CSS transform scaling
const baseWidth = 160
const scale = isSelected ? 1.3 : 1.0
const wrapperWidth = baseWidth * scale

// Center-scaled transform
transform: `translate(-50%, -50%) scale(${scale})`
```

**Handle Positioning:**

```mermaid
graph LR
    subgraph Node
        TL[Top Handle] -.-> Center((Node<br/>Center))
        TR[Right Handle] -.-> Center
        BL[Bottom Handle] -.-> Center
        BR[Left Handle] -.-> Center
    end
    
    style Center fill:#4CAF50
```

### 3. DetailPanel.jsx - Information Display

**Animation Sequence:**
1. **Initial state**: Panel scaled 0.05× at node's screen position
2. **Transition**: 500ms ease-out to normal size at left edge
3. **Content**: Displays markdown wiki content

**Position Calculation:**
```javascript
// Convert world coords to screen coords
const nodeScreenX = (nodePosition.x + 80) * viewport.zoom + viewport.x
const nodeScreenY = (nodePosition.y + 40) * viewport.zoom + viewport.y

// Calculate translation from final position to node position
const translateX = nodeScreenX - panelCenterX
const translateY = nodeScreenY - panelCenterY
```

**Layout:**
- Fixed left panel (50% width - 4rem)
- Markdown editor with Lexical
- Wiki link navigation

## Graph Layout System

### Layout Architecture

```mermaid
graph TB
    User[User Clicks Layout Button] --> Hook[useFlowAnimation Hook]
    Hook --> Algo{Layout Algorithm}
    
    Algo -->|fCoSE| Fcose[applyFcoseLayout]
    Algo -->|Cola| Cola[applyColaLayout]
    Algo -->|AVSDF| Avsdf[applyAvsdfLayout]
    Algo -->|Random| Random[randomizePositions]
    
    Fcose --> Cyto[Cytoscape Headless]
    Cola --> Cyto
    Avsdf --> Cyto
    
    Cyto --> Positions[New Positions]
    Random --> Positions
    
    Positions --> RAF[requestAnimationFrame]
    RAF --> Ease[Ease-out Cubic]
    Ease --> Update[Update Node Positions]
    Update --> Stop{Movement < 0.5px?}
    Stop -->|No| RAF
    Stop -->|Yes| Complete[Animation Complete]
```

### Layout Algorithms

#### 1. fCoSE (Force-directed CoSE)

**Implementation:** [`cytoscapeLayout.js:166-208`](my-react-flow-app/src/utils/cytoscapeLayout.js:166-208)

**Parameters:**
```javascript
{
  quality: 'proof',              // Highest quality
  nodeSeparation: 200,           // Minimum node distance
  idealEdgeLength: 300,          // Target edge length
  nodeRepulsion: 50000,          // Strong repulsion force
  gravity: 0.05,                 // Low gravity (spread out)
  numIter: 5000,                 // Many iterations
  tile: true,                    // Prevent overlaps
}
```

**Use Case:** Primary layout - produces clean, well-distributed graphs

#### 2. Cola (Constraint-based Layout)

**Implementation:** [`cytoscapeLayout.js:118-156`](my-react-flow-app/src/utils/cytoscapeLayout.js:118-156)

**Parameters:**
```javascript
{
  edgeLength: 150,               // Edge length constraint
  nodeSpacing: 90,               // Minimum node spacing
  maxSimulationTime: 4000,       // Max computation time
  convergenceThreshold: 0.01     // Stop when stable
}
```

**Use Case:** Constraint-based layouts with specific distance requirements

#### 3. AVSDF (Adjusted Vertex Spring-based Distributing Force)

**Implementation:** [`cytoscapeLayout.js:64-95`](my-react-flow-app/src/utils/cytoscapeLayout.js:64-95)

**Parameters:**
```javascript
{
  nodeSeparation: 120            // Node separation distance
}
```

**Use Case:** Alternative layout algorithm for variety

### Animation System

**Implementation:** [`useFlowAnimation.js:1-440`](my-react-flow-app/src/hooks/useFlowAnimation.js:1-440)

**Animation Flow:**

```mermaid
sequenceDiagram
    participant User
    participant Hook as useFlowAnimation
    participant RAF as requestAnimationFrame
    participant State as React State
    
    User->>Hook: Click Layout Button
    Hook->>Hook: Store start positions
    Hook->>Cytoscape: Calculate target positions
    Cytoscape-->>Hook: Return new positions
    Hook->>RAF: Start animation loop
    
    loop Every frame (60 FPS)
        RAF->>Hook: Calculate progress
        Hook->>Hook: Apply easing (cubic ease-out)
        Hook->>State: Update node positions
        Hook->>Hook: Check if movement < 0.5px
        alt Still moving
            Hook->>RAF: Continue
        else Sub-pixel movement
            Hook->>Hook: Snap to final position
            Hook->>Hook: setIsAnimating(false)
        end
    end
```

**Easing Function:**
```javascript
// Ease-out cubic for smooth deceleration
const eased = 1 - Math.pow(1 - progress, 3)
```

**Early Termination:**
```javascript
// Stop when remaining movement is sub-pixel
const isEffectivelyComplete = maxRemainingMovement < 0.5
```

## Node Selection System

### Distance-Based Highlighting

**Implementation:** [`graphTraversal.js:8-63`](my-react-flow-app/src/utils/graphTraversal.js:8-63)

**Algorithm:** Breadth-First Search (BFS)

```mermaid
graph TB
    Selected[Selected Node<br/>Distance = 0] --> N1[Neighbor 1<br/>Distance = 1]
    Selected --> N2[Neighbor 2<br/>Distance = 1]
    N1 --> N3[2nd Degree<br/>Distance = 2]
    N2 --> N4[2nd Degree<br/>Distance = 2]
    N3 --> N5[3rd Degree<br/>Distance = 3]
    
    style Selected fill:#1a73e8,color:#fff
    style N1 fill:#4CAF50,color:#fff
    style N2 fill:#4CAF50,color:#fff
    style N3 fill:#FFC107
    style N4 fill:#FFC107
    style N5 fill:#FF5722
```

**Styling Rules:**
- **Distance 0** (selected): Bold, 130% scale, blue border
- **Distance 1** (neighbors): Normal weight, animated edges
- **Distance > 1** (distant): Faded color, hidden edge labels

### Selection Workflow

```mermaid
stateDiagram-v2
    [*] --> NoSelection
    NoSelection --> NodeSelected: User clicks node
    
    state NodeSelected {
        [*] --> CalculateDistances
        CalculateDistances --> UpdateNodeStyles
        UpdateNodeStyles --> UpdateEdgeStyles
        UpdateEdgeStyles --> AnimateViewport
        AnimateViewport --> LoadWiki
        LoadWiki --> ShowPanel
    }
    
    NodeSelected --> NoSelection: User deselects
    NodeSelected --> NodeSelected: User selects different node
```

**Implementation Details:**

1. **Distance Calculation** ([`App.jsx:224-356`](my-react-flow-app/src/App.jsx:224-356)):
   ```javascript
   const distances = calculateNodeDistances(selectedNode.id, nodes, edges)
   ```

2. **Node Styling**:
   - Store `distance` in node data
   - CSS transitions handle visual changes
   - `updateNodeInternals()` refreshes handle positions

3. **Edge Styling**:
   - **Connected** (distance 0): Blue, animated, thick (2.5px)
   - **Distant** (both > 1): Persimmon color, no labels
   - **Default**: Gray

4. **Viewport Animation** ([`App.jsx:373-410`](my-react-flow-app/src/App.jsx:373-410)):
   ```javascript
   // Position selected node at 3/4 of screen width
   const targetScreenX = windowWidth * 3 / 4
   const newViewportX = targetScreenX - (nodeCenterX * zoom)
   setViewport({ x: newViewportX, y: newViewportY, zoom }, { duration: 500 })
   ```

## Edge Handle System

### Smart Handle Selection

**Implementation:** [`App.jsx:14-56`](my-react-flow-app/src/App.jsx:14-56)

**Algorithm:**
1. Calculate all possible handle-to-handle distances
2. Select pair with minimum distance
3. Update edge sourceHandle and targetHandle

```mermaid
graph LR
    subgraph Source Node
        ST[Top]
        SR[Right]
        SB[Bottom]
        SL[Left]
    end
    
    subgraph Target Node
        TT[Top]
        TR[Right]
        TB[Bottom]
        TL[Left]
    end
    
    SR -->|Shortest| TL
    
    style SR fill:#4CAF50
    style TL fill:#4CAF50
```

**Benefits:**
- Optimized edge routing
- Minimal visual clutter
- Automatic adaptation to layout changes

## Wiki Link System

### Architecture

```mermaid
graph TB
    MD[Markdown Text] --> Trans[WikiLinkTransformer]
    Trans --> Lexical[Lexical Editor State]
    Lexical --> WikiNode[WikiLinkNode]
    WikiNode --> DOM[DOM Rendering]
    
    User[User Clicks Link] --> Plugin[LinkClickPlugin]
    Plugin --> Lexical2[Read Editor State]
    Lexical2 --> Extract[Extract Target]
    Extract --> Callback[onWikiLinkClick]
    Callback --> App[App.jsx]
    App --> Select[Select Matching Node]
    
    style WikiNode fill:#e1f5ff
    style Plugin fill:#fff4e1
```

### WikiLinkNode Implementation

**File:** [`WikiLinkNode.js`](my-react-flow-app/src/nodes/WikiLinkNode.js)

**Node Structure:**
```javascript
class WikiLinkNode extends TextNode {
  __target       // Navigation target
  __displayText  // Display text (optional)
  
  createDOM() {
    // Create span with wiki-link class
    element.classList.add('wiki-link')
    element.setAttribute('data-wiki-target', this.__target)
  }
}
```

**Features:**
- Custom Lexical node type
- Immutable updates (Lexical pattern)
- Token behavior (non-segmented)
- Serialization support

### WikiLinkTransformer

**File:** [`WikiLinkTransformer.js`](my-react-flow-app/src/transformers/WikiLinkTransformer.js)

**Syntax Support:**
```markdown
[[Target]]           → Display: "Target", Navigate to: "Target"
[[Display|Target]]   → Display: "Display", Navigate to: "Target"
```

**Regex Patterns:**
```javascript
importRegExp: /\[\[([^\]]+)\]\]/       // Parse existing markdown
regExp: /\[\[([^\]]+)\]\]$/            // Match during typing
trigger: ']'                            // Trigger on closing bracket
```

**Parsing Logic:**
```javascript
// Find last pipe to split display and target
const lastPipeIndex = content.lastIndexOf('|')
if (lastPipeIndex !== -1) {
  displayText = content.substring(0, lastPipeIndex)
  target = content.substring(lastPipeIndex + 1)
}
```

### MarkdownEditor Component

**File:** [`MarkdownEditor.jsx`](my-react-flow-app/src/components/MarkdownEditor.jsx)

**Plugins:**
1. **InitializeMarkdownPlugin**: Convert markdown → Lexical state
2. **OnChangeMarkdownPlugin**: Convert Lexical state → markdown
3. **LinkClickPlugin**: Handle wiki link clicks
4. **MarkdownShortcutPlugin**: Live markdown transformation
5. **ClickableLinkPlugin**: Standard link interaction

**Configuration:**
```javascript
nodes: [
  HeadingNode, ListNode, ListItemNode,
  QuoteNode, CodeNode, LinkNode,
  WikiLinkNode  // Custom wiki links
]

transformers: [...TRANSFORMERS, WIKI_LINK]
```

## Data Flow

### Complete User Interaction Flow

```mermaid
sequenceDiagram
    participant User
    participant App
    participant RF as ReactFlow
    participant Node as CustomNode
    participant Panel as DetailPanel
    participant Editor as MarkdownEditor
    participant Wiki as Wiki Files
    
    User->>RF: Click node
    RF->>App: onNodesChange (select)
    App->>App: setSelectedNode
    App->>App: calculateNodeDistances (BFS)
    App->>Node: Update distance data
    Node->>Node: Scale to 130%
    App->>RF: setViewport (animate)
    App->>Wiki: loadWikiContent
    Wiki-->>App: Return markdown
    App->>Panel: Render with content
    Panel->>Editor: Pass markdown
    Editor->>Editor: Parse to Lexical state
    Editor->>Editor: Render wiki links
    
    User->>Editor: Click wiki link
    Editor->>App: onWikiLinkClick(target)
    App->>App: Find matching node
    App->>RF: Select new node
    RF->>App: Repeat cycle...
```

## Styling System

### CSS Architecture

**Global Styling:** [`index.css`](my-react-flow-app/src/index.css)

**Key CSS Variables:**
```css
:root {
  --distant-node-text-color: #7f1d1d;      /* Dark red */
  --distant-node-background-color: #fef2f2; /* Light red */
  --distant-edge-color: #ff6347;            /* Tomato/persimmon */
}
```

**Transition Strategy:**
- **Nodes**: 300ms ease-out for color, transform, font-weight
- **Handles**: Opacity transitions (invisible by default)
- **Panel**: 500ms ease-out for transform and opacity

### Tailwind Integration

**Configuration:** [`vite.config.js`](my-react-flow-app/vite.config.js)

```javascript
import tailwindcss from "@tailwindcss/vite"

plugins: [react(), tailwindcss()]
```

**Path Aliases:**
```javascript
"@": path.resolve(__dirname, "./src")
```

## Performance Optimizations

### 1. Layout Computation
- **Headless Cytoscape**: No rendering overhead
- **Synchronous execution**: All iterations complete before animation
- **Cached positions**: Store in React state

### 2. Animation System
- **requestAnimationFrame**: Synced to display refresh
- **Early termination**: Stop at sub-pixel movement (< 0.5px)
- **Easing optimization**: Pre-computed cubic ease-out
- **Batch updates**: All nodes updated in single setState

### 3. React Flow Optimizations
- **updateNodeInternals**: Only called for nodes that changed scale
- **Memoized callbacks**: useCallback for all event handlers
- **Filtered changes**: Remove redundant selection changes during drag

### 4. Edge Handle Updates
- **Fixed dimensions**: No dynamic width calculations during animation
- **Batch recalculation**: Update all edges when layout changes
- **Distance caching**: BFS results stored in Map

## Key Algorithms

### 1. Breadth-First Search (Node Distances)

**Complexity:** O(V + E) where V = nodes, E = edges

```javascript
// Build adjacency list: O(V + E)
// BFS traversal: O(V + E)
while (queue.length > 0) {
  const [currentNodeId, currentDistance] = queue.shift()
  for (const neighborId of adjacencyList.get(currentNodeId)) {
    if (!visited.has(neighborId)) {
      distances.set(neighborId, currentDistance + 1)
      queue.push([neighborId, currentDistance + 1])
    }
  }
}
```

### 2. Shortest Edge-Handle Distance

**Complexity:** O(1) - constant 16 comparisons (4 source × 4 target handles)

```javascript
// Calculate Euclidean distance for all handle pairs
Object.values(sourceHandles).forEach(sh => {
  Object.values(targetHandles).forEach(th => {
    const distance = Math.sqrt(
      Math.pow(th.x - sh.x, 2) + 
      Math.pow(th.y - sh.y, 2)
    )
    if (distance < minDistance) {
      minDistance = distance
      bestPair = [sh.name, th.name]
    }
  })
})
```

### 3. Animation Easing

**Ease-out Cubic:**
```javascript
// Gives smooth deceleration
const eased = 1 - Math.pow(1 - progress, 3)

// Interpolate position
const newX = startX + (targetX - startX) * eased
```

## Extension Points

### Adding New Layout Algorithms

1. **Add Cytoscape plugin** in [`cytoscapeLayout.js`](my-react-flow-app/src/utils/cytoscapeLayout.js):
   ```javascript
   export function applyCustomLayout(nodes, edges, options = {}) {
     const cy = cytoscape({ headless: true, elements: reactFlowToCytoscape(nodes, edges) })
     const layout = cy.layout({ name: 'custom', ...options })
     layout.run()
     return extractPositions(cy)
   }
   ```

2. **Add hook method** in [`useFlowAnimation.js`](my-react-flow-app/src/hooks/useFlowAnimation.js):
   ```javascript
   const applyCustomPositions = useCallback(() => {
     const newPositions = applyCustomLayout(nodes, edges, options)
     animateToPositions(newPositions)
   }, [nodes, edges])
   ```

3. **Add UI button** in [`App.jsx`](my-react-flow-app/src/App.jsx)

### Adding Custom Node Types

1. **Create node component** following [`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx) pattern
2. **Register in ReactFlow**:
   ```javascript
   nodeTypes={{ custom: CustomNode, newType: NewNode }}
   ```
3. **Set type in node data**:
   ```javascript
   { id: '1', type: 'newType', data: {...} }
   ```

### Adding New Wiki Link Formats

1. **Update regex** in [`WikiLinkTransformer.js`](my-react-flow-app/src/transformers/WikiLinkTransformer.js)
2. **Modify parsing logic** in `replace` function
3. **Update export logic** for serialization

## Common Issues and Solutions

### Issue: Nodes overlap after layout
**Solution:** Increase `nodeSeparation` and `nodeRepulsion` in fCoSE options

### Issue: Animation feels choppy
**Solution:** Reduce duration or adjust easing function in [`useFlowAnimation.js`](my-react-flow-app/src/hooks/useFlowAnimation.js)

### Issue: Edge handles connect incorrectly
**Solution:** Verify node dimensions in `getEdgeHandles` match actual rendered size

### Issue: Wiki links not navigating
**Solution:** Check that link target matches node title exactly (case-insensitive)

### Issue: Panel animation from wrong position
**Solution:** Ensure viewport coordinates calculated before viewport animation starts

## Conclusion

This architecture provides a robust, performant knowledge graph visualization with sophisticated interaction patterns. The modular design allows easy extension while maintaining clean separation of concerns between visualization (React Flow), computation (Cytoscape), state management (React), and content editing (Lexical).