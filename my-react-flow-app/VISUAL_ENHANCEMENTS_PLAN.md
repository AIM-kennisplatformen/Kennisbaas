# Visual Enhancements Plan - Node Selection Styling

## Overview

This document outlines the implementation plan for enhanced visual feedback when a node is selected in the graph visualization.

## Requirements

When a node is selected:
1. ✨ **Enlarge** the selected node by 130% from its center
2. 🔤 **Bold** the selected node's title
3. 🐜 **Marching ants animation** on edges from selected node to its neighbors
4. 🌫️ **Gray out** nodes that are more than one link away
5. 🏷️ **Hide labels** on edges between greyed-out nodes

When no node is selected, revert all styling to default.

---

## Technical Approach

### 1. Graph Traversal System

Create a utility to calculate node distances from the selected node using **Breadth-First Search (BFS)**.

```mermaid
graph TD
    A[Selected Node] -->|Distance 0| A
    A -->|Distance 1| B[Neighbor 1]
    A -->|Distance 1| C[Neighbor 2]
    B -->|Distance 2| D[Node D]
    C -->|Distance 2| E[Node E]
    C -->|Distance 2| F[Node F]
    D -->|Distance 3| G[Node G]
    
    style A fill:#4CAF50,stroke:#2E7D32,stroke-width:3px
    style B fill:#81C784,stroke:#4CAF50,stroke-width:2px
    style C fill:#81C784,stroke:#4CAF50,stroke-width:2px
    style D fill:#CFD8DC,stroke:#90A4AE,stroke-width:1px
    style E fill:#CFD8DC,stroke:#90A4AE,stroke-width:1px
    style F fill:#CFD8DC,stroke:#90A4AE,stroke-width:1px
    style G fill:#CFD8DC,stroke:#90A4AE,stroke-width:1px
```

#### Implementation Location
**File**: `src/utils/graphTraversal.js` (new file)

#### Function Signature
```javascript
/**
 * Calculate distance of all nodes from a selected node using BFS
 * @param {string} selectedNodeId - ID of the selected node
 * @param {Array} nodes - All nodes in the graph
 * @param {Array} edges - All edges in the graph
 * @returns {Map<string, number>} Map of node ID to distance
 */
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
    
    // Set distance for each neighbor
    neighbors.forEach(neighborId => {
      distances.set(neighborId, currentDistance + 1);
      queue.push(neighborId);
    });
  }
  
  return distances;
}

/**
 * Get IDs of nodes that are direct neighbors (distance = 1)
 * @param {string} nodeId - ID of the node
 * @param {Array} edges - All edges in the graph
 * @returns {Set<string>} Set of neighbor node IDs
 */
export function getNeighborIds(nodeId, edges) {
  const neighbors = new Set();
  edges.forEach(edge => {
    if (edge.source === nodeId) neighbors.add(edge.target);
    if (edge.target === nodeId) neighbors.add(edge.source);
  });
  return neighbors;
}
```

---

### 2. Node Scaling Animation

Enlarge the selected node by 130% while keeping it centered.

#### CSS Approach
Add to `src/index.css`:

```css
/* Node scaling for selected node */
.react-flow__node.selected-enlarged {
  transform: scale(1.3);
  transform-origin: center;
  transition: transform 300ms cubic-bezier(0.4, 0, 0.2, 1);
  z-index: 1000 !important;
}

.react-flow__node {
  transition: transform 300ms cubic-bezier(0.4, 0, 0.2, 1);
}

/* Ensure selected node stays on top */
.react-flow__node.selected-enlarged + .react-flow__handle {
  z-index: 1001;
}
```

#### Implementation in App.jsx

Modify the `useEffect` that handles selected node changes:

```javascript
// In FlowContent component
useEffect(() => {
  if (!selectedNode) {
    // Reset all nodes to default state
    setNodes(currentNodes => currentNodes.map(node => ({
      ...node,
      data: {
        ...node.data,
        isSelected: false,
        distance: undefined
      },
      className: undefined
    })));
    return;
  }
  
  // Calculate distances from selected node
  const distances = calculateNodeDistances(selectedNode.id, nodes, edges);
  
  // Update all nodes with their distance and styling class
  setNodes(currentNodes => currentNodes.map(node => ({
    ...node,
    data: {
      ...node.data,
      isSelected: node.id === selectedNode.id,
      distance: distances.get(node.id) ?? Infinity
    },
    className: node.id === selectedNode.id ? 'selected-enlarged' : undefined
  })));
  
}, [selectedNode]);
```

---

### 3. Bold Title for Selected Node

Modify the node component to apply bold styling to the selected node's label.

#### Implementation in CustomNode.jsx

Update the styling logic:

```javascript
export function CustomNode({ data, isConnectable, selected }) {
  const nodeBackground = data.background || '#fff';
  
  // Check if this is the selected node (from our custom data flag)
  const isSelectedNode = data.isSelected;
  const fontWeight = isSelectedNode ? 'bold' : (data.fontWeight || 'normal');
  
  return (
    <div
      className="custom-node relative transition-all duration-200 p-0"
      style={{
        color: data.color || '#000',
        border: selected
          ? '3px solid #1a73e8'
          : data.border || '1px solid #000',
        borderRadius: data.borderRadius || '3px',
        fontSize: data.fontSize || '12px',
        fontWeight: fontWeight, // Apply bold when selected
        // ... rest of existing styles
      }}
    >
      {/* ... rest of component */}
    </div>
  );
}
```

---

### 4. Marching Ants Animation

Use React Flow's built-in `animated` property for edges connecting to the selected node.

```mermaid
sequenceDiagram
    participant User
    participant App
    participant EdgeUpdate
    participant ReactFlow
    
    User->>App: Select Node
    App->>App: Calculate neighbors
    App->>EdgeUpdate: Update edge data
    EdgeUpdate->>EdgeUpdate: Set animated = true
    EdgeUpdate->>ReactFlow: Pass animated edges
    ReactFlow->>ReactFlow: Apply built-in animation
    Note over ReactFlow: Smooth marching ants effect
```

#### Implementation in App.jsx

Update edges when a node is selected using React Flow's built-in `animated` property:

```javascript
// In FlowContent component
useEffect(() => {
  if (!selectedNode) {
    // Reset edges to default
    setEdges(currentEdges => currentEdges.map(edge => ({
      ...edge,
      animated: false,
      style: { stroke: '#999', strokeWidth: 1.5 }
    })));
    return;
  }
  
  // Update edges - use built-in animated property for marching ants
  setEdges(currentEdges => currentEdges.map(edge => {
    const isConnectedToSelected = 
      edge.source === selectedNode.id || edge.target === selectedNode.id;
    
    return {
      ...edge,
      animated: isConnectedToSelected, // Built-in marching ants animation
      style: isConnectedToSelected 
        ? { stroke: '#1a73e8', strokeWidth: 2.5 }
        : { stroke: '#999', strokeWidth: 1.5 }
    };
  }));
}, [selectedNode]);
```

**Note**: React Flow's `animated` property automatically applies a smooth marching ants effect without requiring custom CSS animations. This is simpler and more performant than custom implementations.

---

### 5. Gray Out Distant Nodes

Apply reduced opacity to nodes more than 1 link away from the selected node.

#### CSS Approach
Add to `src/index.css`:

```css
/* Grayed out nodes (distance > 1) */
.react-flow__node.distant {
  opacity: 0.3;
  transition: opacity 300ms ease;
}

/* Keep close nodes at full opacity */
.react-flow__node.close,
.react-flow__node.selected-enlarged {
  opacity: 1;
  transition: opacity 300ms ease;
}
```

#### Implementation in App.jsx

Update the node styling logic:

```javascript
// In the useEffect for selected node
useEffect(() => {
  if (!selectedNode) {
    // Reset all nodes
    setNodes(currentNodes => currentNodes.map(node => ({
      ...node,
      data: { ...node.data, isSelected: false, distance: undefined },
      className: undefined
    })));
    return;
  }
  
  const distances = calculateNodeDistances(selectedNode.id, nodes, edges);
  
  setNodes(currentNodes => currentNodes.map(node => {
    const distance = distances.get(node.id) ?? Infinity;
    const isSelected = node.id === selectedNode.id;
    const isClose = distance <= 1;
    const isDistant = distance > 1;
    
    let className = '';
    if (isSelected) className = 'selected-enlarged';
    else if (isClose) className = 'close';
    else if (isDistant) className = 'distant';
    
    return {
      ...node,
      data: {
        ...node.data,
        isSelected,
        distance
      },
      className
    };
  }));
}, [selectedNode]);
```

---

### 6. Hide Labels on Edges Between Greyed-Out Nodes

Conditionally hide edge labels when both connected nodes are distant (distance > 1).

#### Implementation in App.jsx

Update the edge styling logic:

```javascript
// In the useEffect for selected node
useEffect(() => {
  if (!selectedNode) {
    // Reset edges
    setEdges(currentEdges => currentEdges.map(edge => ({
      ...edge,
      className: undefined,
      animated: false,
      label: edge.originalLabel || edge.label, // Restore original label
      style: { stroke: '#999', strokeWidth: 1.5 }
    })));
    return;
  }
  
  const distances = calculateNodeDistances(selectedNode.id, nodes, edges);
  const neighborIds = getNeighborIds(selectedNode.id, edges);
  
  setEdges(currentEdges => currentEdges.map(edge => {
    const isConnectedToSelected = 
      edge.source === selectedNode.id || edge.target === selectedNode.id;
    
    const sourceDistance = distances.get(edge.source) ?? Infinity;
    const targetDistance = distances.get(edge.target) ?? Infinity;
    const bothDistant = sourceDistance > 1 && targetDistance > 1;
    
    return {
      ...edge,
      originalLabel: edge.originalLabel || edge.label, // Store original
      label: bothDistant ? '' : (edge.originalLabel || edge.label), // Hide if both distant
      className: isConnectedToSelected ? 'marching-ants' : undefined,
      animated: false,
      style: isConnectedToSelected 
        ? { stroke: '#1a73e8', strokeWidth: 2.5 }
        : { stroke: '#999', strokeWidth: 1.5 }
    };
  }));
}, [selectedNode]);
```

---

## Implementation Checklist

### Phase 1: Setup
- [ ] Create `src/utils/graphTraversal.js` with BFS functions
- [ ] Import graph traversal utilities in `App.jsx`
- [ ] Add CSS animations to `src/index.css`

### Phase 2: Node Styling
- [ ] Implement node scaling (130%) with CSS class
- [ ] Add bold font-weight to selected node in `CustomNode.jsx`
- [ ] Implement gray-out (opacity 0.3) for distant nodes
- [ ] Test node transitions smooth

### Phase 3: Edge Styling
- [ ] Set `animated: true` for edges connected to selected node (uses React Flow's built-in animation)
- [ ] Hide labels on edges between distant nodes
- [ ] Ensure edge colors update correctly

### Phase 4: State Management
- [ ] Update nodes with distance data on selection
- [ ] Update edges with distance data on selection
- [ ] Ensure all styles revert when selection is cleared
- [ ] Test rapid selection changes

### Phase 5: Testing
- [ ] Test with single isolated node
- [ ] Test with highly connected node
- [ ] Test selection/deselection transitions
- [ ] Test animation performance with large graphs
- [ ] Verify no visual glitches during viewport animation

---

## Code Changes Summary

### New Files
1. **`src/utils/graphTraversal.js`** - BFS utilities for distance calculation

### Modified Files
1. **`src/App.jsx`** 
   - Add imports for graph traversal
   - Add useEffect to update node/edge styling on selection
   - Store original edge labels
   
2. **`src/components/CustomNode.jsx`**
   - Add bold font-weight for selected nodes
   - Handle distance-based styling
   
3. **`src/index.css`**
   - Add `.selected-enlarged` class for 130% scaling
   - Add `.distant` class for opacity reduction
   - Add `.close` class for full opacity

---

## Visual States Reference

### Node States

| State | Distance | Scale | Opacity | Font Weight | Border |
|-------|----------|-------|---------|-------------|--------|
| Selected | 0 | 130% | 1.0 | **Bold** | 3px blue |
| Neighbor | 1 | 100% | 1.0 | Normal | 2px original |
| Distant | > 1 | 100% | 0.3 | Normal | 2px original |
| Default | N/A | 100% | 1.0 | Normal | 2px original |

### Edge States

| State | Condition | Stroke | Animation | Label Visible |
|-------|-----------|--------|-----------|---------------|
| Connected to Selected | Source or target is selected | Blue, 2.5px | `animated: true` (React Flow built-in) | Yes |
| Between close nodes | Both distance ≤ 1 | Gray, 1.5px | None | Yes |
| Between distant nodes | Both distance > 1 | Gray, 1.5px | None | **No** |
| Default | No selection | Gray, 1.5px | None | Yes |

---

## Animation Timeline

```mermaid
gantt
    title Selection Animation Timeline
    dateFormat X
    axisFormat %Lms
    
    section Node
    Scale to 130%           :0, 300
    Apply bold              :0, 50
    
    section Edges
    Apply marching ants     :0, 100
    Hide distant labels     :0, 100
    
    section Distant Nodes
    Fade to 30% opacity     :0, 300
```

**Total transition time**: 300ms for smooth, synchronized animations

---

## Performance Considerations

1. **BFS Complexity**: O(V + E) where V = nodes, E = edges
   - Acceptable for graphs with < 1000 nodes
   - Runs only on selection change, not per frame

2. **Animations**: 
   - React Flow's built-in `animated` property is optimized and GPU-accelerated
   - Scale transform is GPU-accelerated
   - Opacity transitions are GPU-accelerated

3. **State Updates**:
   - Single batch update for all nodes
   - Single batch update for all edges
   - Minimize re-renders with proper dependencies

4. **Memory**:
   - Distance map stored only during selection
   - Cleared when selection is removed
   - Original labels stored on edges (small overhead)

---

## Edge Cases to Handle

1. **Disconnected nodes**: Distance = Infinity, should be grayed out
2. **Self-loops**: Should show marching ants if node is selected
3. **Multiple edges between same nodes**: All should have same style
4. **Rapid selection changes**: Cancel ongoing animations
5. **No neighbors**: Only selected node visible, all others grayed
6. **Selection during layout animation**: Wait for layout to complete

---

## Testing Strategy

### Unit Tests
- `calculateNodeDistances()` with various graph topologies
- `getNeighborIds()` with different edge configurations

### Visual Tests
1. Select a central node → verify 130% scale, bold, neighbors highlighted
2. Select a peripheral node → verify most nodes grayed out
3. Deselect → verify all styles revert to default
4. Rapid selection → verify no visual artifacts
5. Large graph (100+ nodes) → verify performance

### Browser Testing
- Chrome (primary)
- Firefox (verify CSS animations)
- Safari (verify transform-origin)

---

## Future Enhancements

1. **Configurable distance threshold**: Allow graying at distance > 2 or > 3
2. **Color gradient by distance**: Gradually fade based on distance
3. **Edge thickness by distance**: Thicker edges for closer nodes
4. **Highlight path**: Show shortest path from selected to any node
5. **Animation customization**: User-configurable animation speed/style
