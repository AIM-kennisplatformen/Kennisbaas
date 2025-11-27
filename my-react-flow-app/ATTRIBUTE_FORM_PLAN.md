# Attribute Form Implementation Plan

## Overview

This document outlines the implementation plan for adding an attribute editing form to the DetailPanel. The form will allow users to edit entity-specific attributes alongside the wiki editor.

## Visual Layout

```
┌─────────────────────────────────────────────────────────────────────┐
│                           Entity Title                               │
│                    (spans full width, large serif font)              │
├──────────────────────┬──────────────────────────────────────────────┤
│                      │                                               │
│   Attribute Form     │              Wiki Editor                      │
│   (33% width)        │              (67% width)                      │
│                      │                                               │
│   ┌──────────────┐   │   ┌─────────────────────────────────────┐    │
│   │ Birth Year * │   │   │                                     │    │
│   │    1992      │   │   │  Markdown content with wiki-links   │    │
│   └──────────────┘   │   │                                     │    │
│                      │   │  [[Luna Rivers]] collaborated with  │    │
│   ┌──────────────┐   │   │  [[The Neon Collective]] on...      │    │
│   │ Birth Place *│   │   │                                     │    │
│   │   Portland   │   │   │                                     │    │
│   └──────────────┘   │   │                                     │    │
│                      │   │                                     │    │
│   ┌──────────────┐   │   │                                     │    │
│   │ Active Years │   │   │                                     │    │
│   │ 2015-present │   │   │                                     │    │
│   └──────────────┘   │   │                                     │    │
│                      │   │                                     │    │
│   (pastel bg color)  │   └─────────────────────────────────────┘    │
│                      │                                               │
└──────────────────────┴──────────────────────────────────────────────┘
```

## Floating Label Input Behavior

The input fields use a floating label pattern:
1. **Empty state**: Label sits inside the input field as placeholder
2. **Focus/Filled state**: Label animates to sit above the field, shrinks in size
3. **Null values**: Display "Unknown" as placeholder text

```
Empty:                    Focused/Filled:
┌──────────────────┐      ┌──────────────────┐
│ Birth Year *     │      │ Birth Year *     │  ← small, above
│                  │  →   │ 1992             │
└──────────────────┘      └──────────────────┘
```

## Entity Type Color Mapping

| Entity Type | Graph Color | Pastel Background |
|-------------|-------------|-------------------|
| musician    | #4CAF50     | #E8F5E9 (light green) |
| band        | #FF5722     | #FFEBE9 (light coral) |
| song        | #2196F3     | #E3F2FD (light blue) |
| genre       | #9C27B0     | #F3E5F5 (light purple) |
| instrument  | #FF9800     | #FFF3E0 (light orange) |
| nugget      | #607D8B     | #ECEFF1 (light gray) |

## Attribute Schema by Entity Type

### Musician
| Attribute     | Type    | Needed | Options |
|---------------|---------|--------|---------|
| birth_year    | integer | ✓      | - |
| death_year    | integer | -      | - |
| birth_place   | string  | ✓      | - |
| real_name     | string  | -      | - |
| active_years  | string  | -      | - |
| image_url     | string  | -      | - |

### Band
| Attribute      | Type    | Needed | Options |
|----------------|---------|--------|---------|
| formed_year    | integer | ✓      | - |
| disbanded_year | integer | -      | - |
| origin         | string  | ✓      | - |
| members_count  | integer | -      | - |
| status         | select  | -      | active, disbanded, hiatus |
| image_url      | string  | -      | - |

### Song
| Attribute          | Type    | Needed | Options |
|--------------------|---------|--------|---------|
| release_year       | integer | ✓      | - |
| duration           | integer | -      | (seconds) |
| album              | string  | -      | - |
| composers          | string  | -      | - |
| lyrics_excerpt     | string  | -      | - |
| recording_location | string  | -      | - |
| chart_position     | integer | -      | - |

### Genre
| Attribute        | Type   | Needed | Options |
|------------------|--------|--------|---------|
| parent_genre     | string | -      | - |
| emerged_decade   | string | ✓      | - |
| origins          | string | ✓      | - |
| characteristics  | string | -      | - |
| popularity_peak  | string | -      | - |

### Instrument
| Attribute      | Type   | Needed | Options |
|----------------|--------|--------|---------|
| category       | select | ✓      | string, percussion, wind, electronic, keyboard |
| origin_region  | string | -      | - |
| first_appeared | string | -      | - |
| range          | string | -      | - |
| difficulty     | select | -      | beginner, intermediate, advanced, expert |
| image_url      | string | -      | - |

## File Structure

```
my-react-flow-app/src/
├── contexts/
│   └── KnowledgeGraphContext.jsx    # NEW: Shared data context
├── components/
│   ├── DetailPanel.jsx              # MODIFY: Two-column layout
│   ├── AttributeForm.jsx            # NEW: Form container
│   ├── FloatingLabelInput.jsx       # NEW: Reusable input component
│   ├── FloatingLabelSelect.jsx      # NEW: Reusable select component
│   └── ...
├── utils/
│   ├── entitySchema.js              # NEW: Attribute definitions per type
│   └── colorUtils.js                # NEW: Pastel color generation
└── ...
```

## Component Specifications

### 1. KnowledgeGraphContext

```jsx
// contexts/KnowledgeGraphContext.jsx
const KnowledgeGraphContext = createContext();

export function KnowledgeGraphProvider({ data, children }) {
  const [entities, setEntities] = useState(data.nuggets);
  
  const getEntityById = useCallback((id) => {
    return entities.find(e => e.id === parseInt(id));
  }, [entities]);
  
  const updateEntity = useCallback((id, updates) => {
    setEntities(prev => prev.map(e => 
      e.id === parseInt(id) ? { ...e, ...updates } : e
    ));
  }, []);
  
  return (
    <KnowledgeGraphContext.Provider value={{ entities, getEntityById, updateEntity }}>
      {children}
    </KnowledgeGraphContext.Provider>
  );
}
```

### 2. FloatingLabelInput

Based on `input-24.jsx` pattern with enhancements:
- Accept `label`, `value`, `onChange`, `type`, `required` props
- Show asterisk (*) for required/needed fields
- Display "Unknown" placeholder for null values
- Auto-save on input/change events

### 3. FloatingLabelSelect

Similar to FloatingLabelInput but for enum fields:
- Dropdown with predefined options
- Same floating label behavior
- Same styling consistency

### 4. AttributeForm

```jsx
// components/AttributeForm.jsx
export function AttributeForm({ entity, onUpdate }) {
  const schema = getSchemaForType(entity.type);
  const bgColor = getPastelColor(entity.type);
  
  return (
    <div style={{ backgroundColor: bgColor }} className="p-4 space-y-4">
      {schema.map(field => (
        field.type === 'select' ? (
          <FloatingLabelSelect
            key={field.name}
            label={field.label}
            value={entity[field.name]}
            options={field.options}
            required={field.needed}
            onChange={(value) => onUpdate(field.name, value)}
          />
        ) : (
          <FloatingLabelInput
            key={field.name}
            label={field.label}
            value={entity[field.name]}
            type={field.type === 'integer' ? 'number' : 'text'}
            required={field.needed}
            onChange={(value) => onUpdate(field.name, value)}
          />
        )
      ))}
    </div>
  );
}
```

### 5. Modified DetailPanel

```jsx
// components/DetailPanel.jsx (modified)
export function DetailPanel({ nodeId, onClose, onWikiLinkClick, ... }) {
  const { getEntityById, updateEntity } = useKnowledgeGraph();
  const entity = getEntityById(nodeId);
  
  const handleAttributeUpdate = (field, value) => {
    updateEntity(nodeId, { [field]: value });
  };
  
  return (
    <div className="...">
      {/* Title spans full width */}
      <h1 className="text-7xl font-serif">{entity.title}</h1>
      
      {/* Two-column layout */}
      <div className="flex flex-1">
        {/* Left: Attribute Form (33%) */}
        <div className="w-1/3">
          <AttributeForm 
            entity={entity} 
            onUpdate={handleAttributeUpdate} 
          />
        </div>
        
        {/* Right: Wiki Editor (67%) */}
        <div className="w-2/3">
          <MarkdownEditor ... />
        </div>
      </div>
    </div>
  );
}
```

## Implementation Order

1. **KnowledgeGraphContext** - Foundation for data sharing
2. **FloatingLabelInput** - Core input component
3. **FloatingLabelSelect** - Select variant
4. **entitySchema.js** - Attribute definitions
5. **colorUtils.js** - Pastel color helper
6. **AttributeForm** - Form container
7. **DetailPanel modifications** - Layout changes
8. **App.jsx integration** - Wire up context

## Data Flow Diagram

```mermaid
flowchart TD
    A[App.jsx] -->|provides| B[KnowledgeGraphProvider]
    B -->|context| C[DetailPanel]
    C -->|getEntityById| D[Entity Data]
    C -->|renders| E[AttributeForm]
    C -->|renders| F[MarkdownEditor]
    E -->|onChange| G[updateEntity]
    G -->|updates| B
    D -->|entity.type| H[getSchemaForType]
    H -->|schema| E
    D -->|entity.type| I[getPastelColor]
    I -->|bgColor| E
```

## Notes

- The `id` field is internal and never shown in the UI
- The `title` field is shown in the header, not in the form
- The `description` field is the wiki content, edited via MarkdownEditor
- All other attributes are shown in the AttributeForm based on entity type
- Changes auto-save on input/change events (no explicit save button)
- Null values display "Unknown" as placeholder
- Required/needed fields are marked with asterisk (*)