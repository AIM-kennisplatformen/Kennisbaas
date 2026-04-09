---
name: Premium Graph Editor
overview: Ship-ready premium graph editor met data-first architectuur, inline node editing, tag systeem, connectie-creatie met relatie-dialoog, JSON import/export, en een donker Linear/Vercel-geinspireerd visueel ontwerp.
todos:
  - id: phase1-data-foundation
    content: "Fase 1 -- Data foundation: KnowledgeGraphContext als enige bron van waarheid voor entities + relationships met volledige CRUD, tags-array op entities, JSON import/export, en wiki-lookup losmaken van mutable titels."
    status: completed
  - id: phase2-flow-restructure
    content: "Fase 2 -- React Flow herstructureren: nodes en edges projecteren vanuit context (niet props), custom edge type registreren, onConnect naar relatie-draft flow, onReconnect toevoegen, duplicate-preventie."
    status: completed
  - id: phase3-editing-surfaces
    content: "Fase 3 -- Editing surfaces: premium CustomNode met inline rename, CustomEdge met pill labels, ConnectionDialog (relation composer), NodeLabelEditor (tag popover), DetailPanel naar inspector evolueren."
    status: completed
  - id: phase4-premium-skin
    content: "Fase 4 -- Premium visual skin: donker canvas met gradient depth, glass inspector panels, ghost previews tijdens drag/connect, handle glow, edge transitions, design tokens in OKLCH."
    status: completed
  - id: phase5-ship-ready
    content: "Fase 5 -- Ship-ready afronding: keyboard accessibility, focus states, ARIA labels, empty/loading/validation states, export/import test met gewijzigde data, cleanup Vite leftovers."
    status: completed
isProject: false
---

# Premium Graph Editor -- Ship-Ready Redesign

## Productrichting

We bouwen een hybride editor: snelle acties op het canvas (rename, connect), gestructureerde bewerking in een premium inspector (tags, relatie-details, properties, wiki). De aanpak is data-first: eerst een betrouwbare bron van waarheid opzetten, dan pas de editing surfaces en visuele polish erop bouwen.

## Huidige staat

React 19 + Vite 7 + Tailwind v4 + shadcn/ui + React Flow v12 (`@xyflow/react`). Werkende graph met:
- Custom nodes ([`CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx)) met drag handles, distance-based styling, CSS scale
- Default edge type met basic labels en arrow markers
- Detail panel ([`DetailPanel.jsx`](my-react-flow-app/src/components/DetailPanel.jsx)) met wiki content en attribute form
- State via React Context ([`KnowledgeGraphContext.jsx`](my-react-flow-app/src/contexts/KnowledgeGraphContext.jsx)) -- alleen entities, geen relationships
- Layout via headless Cytoscape (fCoSE, Cola, AVSDF)
- Data uit `knowledge-graph/example-data.json` met entities en relationships

**Kernproblemen:**
- Handles zijn `opacity-0 pointer-events-none` -- connecties maken is onmogelijk
- `onConnect` voegt edges alleen toe aan lokale React Flow state, niet aan de context store
- Relationships zijn geen volwaardige bron van waarheid -- edges worden uit `data.allEdges` opgebouwd, los van context
- Geen inline editing van node-namen of labels
- Geen manier om relaties te beschrijven bij het aanmaken van connecties
- Wiki-loading is gekoppeld aan mutable node-titel (breekt bij rename)
- Veel inline styles in plaats van Tailwind
- Visueel functioneel maar niet premium (grijze achtergronden, basic borders, geen dieptesysteem)

## Design Philosophy

Uit de [frontend-design SKILL](/Users/wouter/Desktop/CURSOR/KNOWLEDGE-PLATFORMS/skills/frontend-design/SKILL.md) en [prototypes](/Users/wouter/Desktop/CURSOR/KNOWLEDGE-PLATFORMS/prototypes/):

- **Restraint is luxury** -- witruimte, subtiele schaduwen, minimaal kleurgebruik
- **Single source of truth** -- edits mogen nooit alleen visueel bestaan
- **Direct manipulation** -- rename en connecties voelen als canvas-acties, niet als formulierwerk
- **Progressive disclosure** -- essentieel op hover/select; detail in inspector
- **Calm premium motion** -- micro-animaties, ghost previews, glass surfaces; geen drukke gimmicks
- **Readable graph first** -- labels, tags en edge-pills versterken de graaf, niet verstoppen
- **OKLCH colors** -- semantic tokens, nooit hardcoded hex
- **Anti-slop** -- geen rainbow gradients, geen zware schaduwen overal, geen animaties op alles

## Architectuur

```mermaid
flowchart LR
    CanvasEdit["Canvas edits: rename, connect, reconnect"] --> GraphStore["KnowledgeGraphContext: entities + relationships"]
    InspectorEdit["Inspector edits: tags, properties, relation details"] --> GraphStore
    GraphStore --> FlowProjection["React Flow: nodes + custom edges (projectie)"]
    GraphStore --> JsonIO["JSON import/export (persistence)"]
    GraphStore --> WikiLookup["Wiki lookup by stable entity ID"]
```

```mermaid
flowchart TB
    subgraph userActions [User Actions]
        doubleClickNode["Double-click node: inline rename"]
        dragHandle["Drag from handle: create connection"]
        reconnectEdge["Drag edge endpoint: reconnect"]
        doubleClickEdge["Double-click edge: edit label"]
        clickLabel["Click tag badge: edit tags"]
        selectNode["Click node: open inspector"]
    end

    subgraph editingSurfaces [Editing Surfaces]
        inlineEdit["Inline name input on node"]
        tagPopover["Tag editor popover"]
        relationComposer["Relation composer dialog"]
        edgePillEdit["Edge pill inline edit"]
        inspector["Inspector panel: properties, tags, relationships, wiki"]
    end

    subgraph stateLayer [State: KnowledgeGraphContext]
        entities["entities + tags"]
        relationships["relationships CRUD"]
        jsonIO["JSON serialize/deserialize"]
    end

    doubleClickNode --> inlineEdit --> entities
    clickLabel --> tagPopover --> entities
    selectNode --> inspector --> entities
    dragHandle --> relationComposer --> relationships
    reconnectEdge --> relationships
    doubleClickEdge --> edgePillEdit --> relationships
    inspector --> relationships
    entities --> jsonIO
    relationships --> jsonIO
```

---

## Fase 1. Data Foundation

**Doel:** KnowledgeGraphContext als enige bron van waarheid, met persistentie via JSON.

### 1a. KnowledgeGraphContext uitbreiden

**File:** [`my-react-flow-app/src/contexts/KnowledgeGraphContext.jsx`](my-react-flow-app/src/contexts/KnowledgeGraphContext.jsx)

Huidige staat: bevat alleen `entities`, `getEntityById`, `updateEntity`. Relationships worden niet in context beheerd.

Uitbreiden met:

```javascript
// Relationship CRUD
addRelationship({ sourceId, targetId, labelForward, labelBackward, description })
updateRelationship(id, updates)    // label, description, etc.
reconnectRelationship(id, { newSourceId?, newTargetId? })
deleteRelationship(id)

// Entity uitbreidingen
updateEntity(id, updates)          // bestaand -- uitbreiden voor tags
addEntity({ title, type, tags })   // nieuw
deleteEntity(id)                   // nieuw -- cascade delete relationships

// Tags
// tags wordt een array van strings op de entity: { ...entity, tags: ['jazz', 'pioneer'] }

// JSON I/O
exportGraph()    // retourneert { nuggets: [...], relationships: [...] } compatibel met example-data.json
importGraph(json) // laadt nieuw databestand, vervangt huidige state
```

- Auto-generated IDs: `Math.max(...existingIds) + 1`
- Alle mutaties immutable (React Flow v12 vereiste)
- Duplicate-preventie: geen self-loops tenzij expliciet, geen dubbele edge met identieke richting + label zonder bevestiging

### 1b. Wiki-lookup stabiliseren

**File:** [`my-react-flow-app/src/utils/wikiLoader.js`](my-react-flow-app/src/utils/wikiLoader.js)

Huidige staat: zoekt wiki-bestanden op node-titel in bestandsnaam. Breekt zodra titels wijzigen.

Actie:
- Primaire lookup op entity `id` (bestandsnaam `{id}.md` of een mapping)
- Fallback op titel voor backward compatibility
- Zodat rename de wiki-connectie niet breekt

### 1c. JSON import/export

- `exportGraph()` schrijft naar dezelfde structuur als `knowledge-graph/example-data.json`
- Bevat alle edits: gewijzigde titels, nieuwe tags, nieuwe/gewijzigde relaties
- Compact UI: export-knop in de floating button bar, import via file picker
- Dit is de eerste persistence-laag; backend-later stap vereist geen UX-herbouw

### 1d. main.jsx aanpassen

**File:** [`my-react-flow-app/src/main.jsx`](my-react-flow-app/src/main.jsx)

- Verplaats data-transformatie naar KnowledgeGraphContext
- App ontvangt alleen raw JSON, context doet de normalisatie
- Elimineer dubbele data-mapping (nu in main.jsx EN App.jsx)

---

## Fase 2. React Flow Herstructureren

**Doel:** Nodes en edges als projectie vanuit context, niet als losse state.

### 2a. App.jsx refactor

**File:** [`my-react-flow-app/src/App.jsx`](my-react-flow-app/src/App.jsx)

Huidige staat: `FlowContent` beheert `nodes`/`edges` in lokale `useState`, afgeleid uit `entities` + `data.allEdges` in een `useEffect`. Nieuwe connecties via `onConnect` gaan alleen naar lokale state.

Wijzigingen:
- **Nodes projecteren vanuit `context.entities`** -- `useMemo` dat entities mapt naar React Flow nodes
- **Edges projecteren vanuit `context.relationships`** -- `useMemo` dat relationships mapt naar React Flow edges met custom type
- Posities apart bijhouden (React Flow beheert drag-posities; die hoeven niet in context)
- `onConnect` vervangt door: pending connection opslaan, ConnectionDialog openen, bij confirm `addRelationship` aanroepen
- `onReconnect` toevoegen voor bestaande edges: roept `reconnectRelationship` aan
- Register `edgeTypes={{ custom: CustomEdge }}` naast `nodeTypes={{ custom: CustomNode }}`
- `onNodeDoubleClick` handler: zet editing node ID in state
- `onEdgeDoubleClick` handler: zet editing edge ID in state
- Verwijder hidden header/footer divs
- Vervang alle inline `style={{}}` door Tailwind classes

### 2b. React Flow Background

- Importeer `Background` uit `@xyflow/react`
- Donker canvas met subtiel dot-patroon, lage opacity
- `colorMode="dark"` of `"system"` als basis

---

## Fase 3. Editing Surfaces

### 3a. Premium CustomNode

**File:** [`my-react-flow-app/src/components/CustomNode.jsx`](my-react-flow-app/src/components/CustomNode.jsx)

Volledige redesign als premium card:

**Display mode:**
- Clean card met `bg-card` achtergrond, `border-border/40`, `rounded-xl`
- Node title in `font-semibold text-sm`
- Type label als kleine gekleurde badge (pill) onder titel
- Custom tags als compacte pills; overflow `+N` badge
- Subtiele `shadow-sm` in rust, `shadow-md` + `-translate-y-px` op hover (lift effect)
- Alle transities `duration-200 ease-out`

**Edit mode (double-click):**
- Titel wordt inline `<input>` met `className="nodrag nopan"`
- **Lokale component state** voor input (React Flow best practice: voorkom cursor-jump)
- Sync naar `context.updateEntity()` op blur of Enter
- Escape annuleert en herstelt originele waarde
- Auto-focus en select-all bij activeren

**Handles:**
- 4 source + 4 target handles (top/right/bottom/left) -- behoud huidige architectuur
- **Zichtbaar op node hover**: `opacity-0 group-hover:opacity-100`
- Kleine cirkels (`w-3 h-3`) met `bg-primary/60` en `ring-2 ring-primary/20`
- Glow bij handle hover: `hover:bg-primary hover:shadow-[0_0_8px_var(--primary)]`
- `transition-all duration-150` voor smooth reveal
- `pointer-events-none` verwijderen zodat connecties werken

**Distance-based styling (behoud bestaande logica):**
- Selected: `ring-2 ring-primary shadow-lg scale-105`
- Neighbor (distance 1): volle opacity, normale styling
- Distant (distance > 1): `opacity-40`, muted kleuren, geen shadow

### 3b. Tag Editor

**Nieuw component:** `my-react-flow-app/src/components/NodeLabelEditor.jsx`

Gebruikt shadcn `Popover` ([`ui/popover.jsx`](my-react-flow-app/src/components/ui/popover.jsx)):

- Tags tonen als compacte pills op de node
- Klik op pill of "+" knop: opent tag editor popover
- Popover bevat:
  - **Type selector**: dropdown met beschikbare types (musician, band, song, genre, instrument, custom)
  - **Tag chips**: autocomplete input met create-on-Enter, X om te verwijderen
- Alle interacties met `className="nodrag nopan nowheel"`
- Sync naar `context.updateEntity(id, { type, tags: [...] })`

### 3c. Custom Edge met Pill Labels

**Nieuw component:** `my-react-flow-app/src/components/CustomEdge.jsx`

Gebruikt `BaseEdge`, `EdgeLabelRenderer`, `getBezierPath` uit `@xyflow/react`:

- Smooth bezier pad met `stroke: var(--muted-foreground)`, `strokeWidth: 1.5`
- Arrow marker op target-einde
- **Floating HTML pill label** via `EdgeLabelRenderer`:
  - Gepositioneerd op pad-middelpunt via `labelX`/`labelY`
  - Pill-stijl: `bg-card text-xs text-muted-foreground border border-border/40 rounded-full px-2 py-0.5`
  - `pointer-events: all` voor interactiviteit
  - **Double-click om te bewerken**: schakelt naar inline input
  - Hover: achtergrondwijziging + cursor pointer
- Connected edges (naar selected node): `stroke: var(--primary)`, `strokeWidth: 2`, label `text-foreground`
- Distant edges: zeer lage opacity
- **Reconnectable**: `edge.reconnectable = true` voor drag-to-reconnect

### 3d. Connection Dialog (Relation Composer)

**Nieuw component:** `my-react-flow-app/src/components/ConnectionDialog.jsx`

Gebruikt shadcn `Dialog` ([`ui/dialog.jsx`](my-react-flow-app/src/components/ui/dialog.jsx)):

**Flow:**
1. User sleept connectie van source handle naar target handle
2. `onConnect` vuur -- sla pending connectie op, open dialog
3. Dialog toont:
   - Source en target node-naam met type-badges
   - **Forward label** (verplicht): "Hoe relateert [Source] aan [Target]?"
   - **Backward label** (optioneel): auto-suggestie inverse
   - **Beschrijving** (optioneel): textarea
4. "Create" bevestigt en roept `context.addRelationship()` aan
5. Cancel verwijdert de pending connectie

**UX:**
- Auto-focus op forward label input
- Keyboard: Enter submit, Escape cancel
- Ghost preview line blijft zichtbaar totdat dialog is afgehandeld

### 3e. Inspector Panel evolutie

**File:** [`my-react-flow-app/src/components/DetailPanel.jsx`](my-react-flow-app/src/components/DetailPanel.jsx)

Evolueer van wiki-viewer naar een volwaardig inspector panel:

- Secties: **Properties** (title, type, beschrijving) | **Tags** (chip editor) | **Relationships** (lijst van connecties, klikbaar) | **Wiki** (bestaande markdown editor)
- Hergebruik [`AttributeForm.jsx`](my-react-flow-app/src/components/AttributeForm.jsx) voor typed fields
- Tag editing via embedded `NodeLabelEditor`
- Relationship sectie toont inkomende en uitgaande relaties met edit-mogelijkheid
- Glass-morphism styling voor premium uitstraling

---

## Fase 4. Premium Visual Skin

### 4a. Donker Canvas

**Files:** [`index.css`](my-react-flow-app/src/index.css), [`App.css`](my-react-flow-app/src/App.css), [`App.jsx`](my-react-flow-app/src/App.jsx)

- Donker thema als default editor skin (dark class op canvas wrapper)
- React Flow `<Background>` met subtiel dot-patroon, lage opacity op donkere achtergrond
- Zachte gradient depth op canvas (subtiele radiale gradient vanuit centrum)
- Optionele subtiele noise-texture overlay (zoals in prototypes)

### 4b. Design Tokens

**File:** [`my-react-flow-app/src/index.css`](my-react-flow-app/src/index.css)

Graph-specifieke CSS custom properties:
- `--graph-handle-size`, `--graph-handle-color`, `--graph-handle-glow`
- `--graph-edge-color`, `--graph-edge-selected-color`, `--graph-edge-width`
- `--graph-node-shadow`, `--graph-node-hover-shadow`
- Alle in OKLCH, coherent met bestaande shadcn tokens

### 4c. Micro-interacties

- **Handle glow**: zachte pulserende glow bij hover
- **Ghost connection line**: dashed, semi-transparant met animated dash offset tijdens drag
- **Edge hover**: lichte brightness-toename, stroke-width transitie
- **Node lift**: `-translate-y-px` + `shadow-md` op hover
- **Inspector glass**: `backdrop-blur-xl bg-card/80 border-border/20` op het inspector panel
- Alle animaties met `motion-reduce:transition-none`

### 4d. Cleanup

- Verwijder Vite template leftovers uit `App.css` (`.logo`, `.card`, `.read-the-docs`)
- Verwijder alle hardcoded kleuren uit componenten
- Vervang `style={{}}` objecten door Tailwind classes
- Canvas controls compacter en premium

---

## Fase 5. Ship-Ready Afronding

- **Keyboard accessibility**: rename met Enter/Escape, Tab-navigatie, focus-visible rings
- **ARIA labels**: op node actions, edge actions, dialog controls
- **Empty states**: nieuwe graaf zonder data, geen zoekresultaten
- **Loading states**: skeleton shimmer bij wiki-laden
- **Validation**: verplichte velden markeren, duplicate edge waarschuwing
- **Export/import test**: handmatig verifieer met gewijzigde titels, nieuwe tags, nieuwe relaties
- **Performance check**: memoize node/edge components, stabiele `nodeTypes`/`edgeTypes` referenties

---

## File Change Summary

**Gewijzigde bestanden:**
- `src/contexts/KnowledgeGraphContext.jsx` -- volledige CRUD voor entities + relationships, tags, JSON I/O
- `src/components/CustomNode.jsx` -- premium redesign met inline edit, tags, hover handles
- `src/components/DetailPanel.jsx` -- evolueer naar inspector met properties/tags/relationships/wiki secties
- `src/App.jsx` -- nodes/edges als projectie uit context, custom edge type, connection flow, dark canvas, Tailwind cleanup
- `src/main.jsx` -- vereenvoudig, verplaats transformatie naar context
- `src/utils/wikiLoader.js` -- ID-gebaseerde lookup, fallback op titel
- `src/App.css` -- verwijder leftovers, graph-specifieke styles
- `src/index.css` -- graph design tokens, donker thema tuning

**Nieuwe bestanden:**
- `src/components/CustomEdge.jsx` -- bezier edge met pill label, inline edit, reconnect
- `src/components/ConnectionDialog.jsx` -- relation composer dialog
- `src/components/NodeLabelEditor.jsx` -- tag editor popover

---

## UX Principes Toegepast

- **Direct manipulation** -- double-click voor inline edit, drag om te connecten
- **Progressive disclosure** -- handles verschijnen op hover, detail in inspector
- **Single source of truth** -- alle edits gaan door context, nooit alleen visueel
- **Immediate feedback** -- smooth transities op alle state changes (200ms ease-out)
- **Forgiving design** -- Escape om te annuleren, dialog om connecties te bevestigen
- **Calm premium motion** -- ghost previews, glass surfaces, geen drukke gimmicks
- **Consistency** -- alle interactieve elementen volgen dezelfde hover/focus patronen
- **Accessibility** -- focus-visible rings, keyboard navigatie, ARIA labels
- **Performance** -- lokale state voor inputs, memoized componenten, GPU-only animaties
- **Persistence-ready** -- JSON I/O nu, backend later zonder UX-herbouw
