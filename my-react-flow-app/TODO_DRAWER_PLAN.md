# To-Do Drawer Implementation Plan

## Overview

This document outlines the implementation plan for a to-do list system that automatically tracks and displays unfinished nodes within the knowledge graph application. The drawer provides a collapsible interface anchored to the left edge of the window.

## Unfinished Node Criteria

A node qualifies as "unfinished" when it meets **any** of the following criteria:

| Criterion | Check Logic |
|-----------|-------------|
| Missing/Default Type | `type` is absent OR `type === "nugget"` |
| Invalid Title | `title` is missing OR `title.includes("????")` |
| Missing Required Attributes | Any attribute marked `needed: true` in schema has empty/null/undefined value |
| Missing Description | `description` is empty, null, or undefined |

### Entity Schema Reference

From [`entitySchema.js`](my-react-flow-app/src/utils/entitySchema.js):

```javascript
// Required attributes by entity type:
musician: [birth_year, birth_place]
band: [formed_year, origin]
song: [release_year]
genre: [emerged_decade, origins]
instrument: [category]
nugget: [] // No specific attributes
```

## UI Design

### Visual States

```
┌─────────────────────────────────────────────────────────────────┐
│                    DRAWER COLLAPSED                              │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│ ┌──┐                                                             │
│ │7 │  ┌─────────────────────┬─────────────────────────────────┐ │
│ │  │  │                     │                                 │ │
│ │t │  │    Editor Panel     │       Graph Area                │ │
│ │o │  │                     │                                 │ │
│ │d │  │                     │                                 │ │
│ │o │  │                     │                                 │ │
│ │s │  │                     │                                 │ │
│ └──┘  └─────────────────────┴─────────────────────────────────┘ │
│  ↑                                                               │
│  Tab button (rotated text, sticks out from left edge)           │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│                    DRAWER EXPANDED                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│ ┌────────────────────┬──┬────────────┬────────────────────────┐ │
│ │                    │  │            │                        │ │
│ │   To-Do List       │H │  Editor    │    Graph Area          │ │
│ │                    │i │  Panel     │                        │ │
│ │  • Dylan Cross     │d │            │                        │ │
│ │    - Type: nugget  │e │            │                        │ │
│ │    - Birth year    │  │            │                        │ │
│ │                    │  │            │                        │ │
│ │  • Sophie Blake    │  │            │                        │ │
│ │    - Birth year    │  │            │                        │ │
│ │                    │  │            │                        │ │
│ └────────────────────┴──┴────────────┴────────────────────────┘ │
│                       ↑                                          │
│                      "Hide" button (folded over appearance)      │
└─────────────────────────────────────────────────────────────────┘
```

### Styling Specifications

| Property | Value |
|----------|-------|
| Background | Dark grey (`#1e1e1e` or similar) |
| Text Color | White (`#ffffff`) |
| Drawer Width | 300-350px expanded |
| Tab Width | ~32px collapsed |
| Animation | Smooth slide (300-500ms, ease-out) |
| Z-index | Above content (z-50) |

## Component Architecture

### File Structure

```
src/
├── components/
│   ├── TodoDrawer/
│   │   ├── TodoDrawer.jsx       # Main drawer container
│   │   ├── TodoItem.jsx         # Individual todo item
│   │   └── TodoTabButton.jsx    # Collapsed tab trigger
│   └── ui/
│       └── (existing shadcn components)
├── utils/
│   └── nodeValidation.js        # Unfinished node detection
└── hooks/
    └── useUnfinishedNodes.js    # Custom hook for todo logic
```

### Component Details

#### 1. `nodeValidation.js` - Utility Functions

```javascript
// Determines if a node is unfinished and returns validation issues
function validateNode(entity, schema) {
  const issues = [];
  
  // Check type
  if (!entity.type || entity.type === 'nugget') {
    issues.push({ 
      field: 'type', 
      message: 'Type is missing or set to nugget',
      severity: 'warning'
    });
  }
  
  // Check title
  if (!entity.title || entity.title.includes('????')) {
    issues.push({ 
      field: 'title', 
      message: 'Title is missing or contains placeholder',
      severity: 'error'
    });
  }
  
  // Check required attributes
  const requiredFields = schema.filter(f => f.needed);
  requiredFields.forEach(field => {
    const value = entity[field.name];
    if (value === null || value === undefined || value === '') {
      issues.push({ 
        field: field.name, 
        label: field.label,
        message: `${field.label} is required`,
        severity: 'error'
      });
    }
  });
  
  // Check description
  if (!entity.description || entity.description.trim() === '') {
    issues.push({ 
      field: 'description', 
      message: 'Description is empty',
      severity: 'warning'
    });
  }
  
  return issues;
}

function getUnfinishedNodes(entities, entitySchemas) {
  return entities
    .map(entity => {
      const schema = entitySchemas[entity.type] || [];
      const issues = validateNode(entity, schema);
      return issues.length > 0 ? { entity, issues } : null;
    })
    .filter(Boolean);
}
```

#### 2. `useUnfinishedNodes.js` - Custom Hook

```javascript
function useUnfinishedNodes() {
  const { entities } = useKnowledgeGraph();
  
  const unfinishedNodes = useMemo(() => {
    return getUnfinishedNodes(entities, entitySchemas);
  }, [entities]);
  
  return {
    unfinishedNodes,
    count: unfinishedNodes.length
  };
}
```

#### 3. `TodoDrawer.jsx` - Main Component

```jsx
function TodoDrawer({ onSelectNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const { unfinishedNodes, count } = useUnfinishedNodes();
  
  const handleItemClick = (nodeId, fieldToFocus) => {
    onSelectNode(nodeId, fieldToFocus);
    // Optionally close drawer after selection
  };
  
  return (
    <div className="todo-drawer-container">
      {/* Tab Button - visible when collapsed */}
      <TodoTabButton 
        count={count} 
        isOpen={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      />
      
      {/* Drawer Content - slides in/out */}
      <div className={`drawer-panel ${isOpen ? 'open' : ''}`}>
        <div className="drawer-header">
          <h2>Unfinished Items</h2>
        </div>
        <div className="drawer-content">
          {unfinishedNodes.map(({ entity, issues }) => (
            <TodoItem
              key={entity.id}
              entity={entity}
              issues={issues}
              onClick={handleItemClick}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
```

#### 4. `TodoTabButton.jsx` - Trigger Button

```jsx
function TodoTabButton({ count, isOpen, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`todo-tab-button ${isOpen ? 'open' : ''}`}
    >
      <ListTodoIcon className="icon" />
      <span className="label">
        {isOpen ? 'Hide' : `${count} to-do${count !== 1 ? 's' : ''}`}
      </span>
    </button>
  );
}
```

#### 5. `TodoItem.jsx` - Individual Item

```jsx
function TodoItem({ entity, issues, onClick }) {
  return (
    <div className="todo-item">
      <div 
        className="todo-item-header"
        onClick={() => onClick(entity.id, issues[0]?.field)}
      >
        <span className="entity-title">{entity.title}</span>
        <span className="issue-count">{issues.length} issues</span>
      </div>
      <ul className="issue-list">
        {issues.map((issue, idx) => (
          <li 
            key={idx}
            className={`issue ${issue.severity}`}
            onClick={() => onClick(entity.id, issue.field)}
          >
            {issue.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
```

## Click-to-Navigate Flow

When a user clicks on a todo item:

```mermaid
flowchart TD
    A[User clicks todo item] --> B[Get node ID and field name]
    B --> C[Call onSelectNode in App.jsx]
    C --> D[Select node in graph]
    D --> E[Open DetailPanel]
    E --> F[Set focus on target field]
    F --> G[Apply highlight animation]
    G --> H[Animation fades after 1-2s]
```

### Field Highlighting Implementation

1. **Add ref tracking in DetailPanel**: Store refs to form fields
2. **Pass target field via props or context**: When todo item clicked
3. **Focus and animate**: 
   - `inputRef.current.focus()`
   - Add CSS class for pulse/glow animation
   - Remove class after animation completes

```css
@keyframes field-highlight {
  0% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0.7); }
  50% { box-shadow: 0 0 0 8px rgba(59, 130, 246, 0.3); }
  100% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0); }
}

.field-highlight {
  animation: field-highlight 1.5s ease-out;
}
```

## Integration Points

### App.jsx Changes

```jsx
// Add state for the field to highlight
const [fieldToHighlight, setFieldToHighlight] = useState(null);

// Handler for todo item clicks
const handleTodoSelect = useCallback((nodeId, fieldName) => {
  const targetNode = nodes.find(n => n.id === String(nodeId));
  if (targetNode) {
    // Select the node
    setNodes(currentNodes => 
      currentNodes.map(n => ({
        ...n,
        selected: n.id === targetNode.id
      }))
    );
    setSelectedNode(targetNode);
    setFieldToHighlight(fieldName);
    
    // Animate viewport to node
    // ... existing viewport animation code
  }
}, [nodes, edges]);

// In render:
<TodoDrawer onSelectNode={handleTodoSelect} />
<DetailPanel 
  fieldToHighlight={fieldToHighlight}
  onHighlightComplete={() => setFieldToHighlight(null)}
  // ... other props
/>
```

### DetailPanel Changes

```jsx
// Add ref map for form fields
const fieldRefs = useRef({});

// Effect to handle highlighting
useEffect(() => {
  if (fieldToHighlight && fieldRefs.current[fieldToHighlight]) {
    const element = fieldRefs.current[fieldToHighlight];
    element.focus();
    element.classList.add('field-highlight');
    const timer = setTimeout(() => {
      element.classList.remove('field-highlight');
      onHighlightComplete?.();
    }, 1500);
    return () => clearTimeout(timer);
  }
}, [fieldToHighlight]);

// Pass refs to AttributeForm
<AttributeForm
  fieldRefs={fieldRefs}
  // ... other props
/>
```

## shadcn/ui Components to Add

While we can build a custom drawer, we may want these for styling consistency:

```bash
# Optional - for consistent button styling
npx shadcn@latest add button

# For smooth animations (if not already present)
npx shadcn@latest add collapsible

# For the todo item accordion-style expansion
npx shadcn@latest add accordion
```

## CSS Animations

```css
/* Drawer slide animation */
.drawer-panel {
  transform: translateX(-100%);
  transition: transform 300ms ease-out;
}

.drawer-panel.open {
  transform: translateX(0);
}

/* Tab button rotation when collapsed */
.todo-tab-button:not(.open) .label {
  writing-mode: vertical-rl;
  text-orientation: mixed;
  transform: rotate(180deg);
}

/* Tab button "folded over" effect when open */
.todo-tab-button.open {
  border-left: none;
  border-radius: 0 8px 8px 0;
}
```

## Example Data Analysis

From [`example-data.json`](knowledge-graph/example-data.json), these nodes would appear as unfinished:

| ID | Title | Type | Issues |
|----|-------|------|--------|
| 8 | Tyler Quinn | musician | Missing `birth_place` (required) |
| 9 | Nina Santos | musician | Missing `birth_year` (required) |
| 12 | Dylan Cross | nugget | Type is nugget, missing all musician attrs |
| 20 | Wildfire | nugget | Type is nugget |
| 22 | Starlight Avenue | song | Missing `release_year` (required) |
| 25 | Stellar Drift | band | Missing `formed_year` (required) |
| 33 | Bass | instrument | Missing `category` (null) |

## Implementation Order

1. **Create utility functions** (`nodeValidation.js`) - Detection logic
2. **Create custom hook** (`useUnfinishedNodes.js`) - Reactive data
3. **Build TodoTabButton** - The collapsed trigger
4. **Build TodoItem** - Display individual items
5. **Build TodoDrawer** - Container with animation
6. **Integrate into App.jsx** - Add to layout
7. **Add field highlighting** - Focus and animate
8. **Polish animations** - Transitions and timing

## Notes

- The drawer overlays content rather than pushing it
- Animation should be smooth and not jarring
- The tab button should be visually distinct from the main content
- Consider keyboard accessibility (Escape to close, Tab navigation)
- Badge count should update in real-time as entities are edited