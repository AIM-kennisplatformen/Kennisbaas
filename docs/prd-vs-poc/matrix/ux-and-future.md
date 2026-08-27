# Coverage — UX specification and post-MVP ideas

Two sources that sit outside the story list: the UI/UX specification (plus the
PRD's own design-goals chapter) and the explicit post-MVP list.

## Deduplication rule

`user-interaction-and-design-goals.md` and `knowledge-graph-wiki-ui-ux-spec.md`
overlap heavily — both describe the split view, snap grid, WCAG target and mobile
behaviour. Every requirement below is therefore tagged:

| Tag | Meaning |
|---|---|
| `covered-by-story` | A story already carries it; the row is a cross-check only |
| `spec-only` | Only the UX sources state it; may produce a backlog item |
| `visual-token` | Concrete design value (font, hex, pixel size) — recorded, never a ticket on its own |

Visual tokens are deliberately excluded from `backlog.yaml`. The POC made its own
visual choices and re-litigating a 2025 palette is not a gap; it is a design
decision that belongs with whoever owns the interface.

## Normative UX requirements

| # | Requirement | Source | Tag | Status | Story | Cap |
|---|---|---|---|---|---|---|
| 1 | Split-view wiki and graph, adjustable ratio | both | `covered-by-story` | `implemented` | 0.5.1 | — |
| 2 | Direct manipulation of the graph | both | `covered-by-story` | `implemented` | 5.2 | — |
| 3 | Grid snapping while dragging entities | both | `covered-by-story` | `missing` | 5.2 | CAP-012 |
| 4 | Graph snap grid of 20px | ux-spec | `covered-by-story` | `missing` | 5.2 | CAP-012 |
| 5 | Wiki-link creation with optional `[[type:Name]]` | both | `covered-by-story` | `partial` | 4.3 | CAP-010 |
| 6 | Side-panel property editing from schema | both | `covered-by-story` | `implemented` | 6.2 | — |
| 7 | AI suggestions as dotted lines with accept/reject | both | `covered-by-story` | `missing` | 7.1 | CAP-016 |
| 8 | To-do list in a dedicated panel | both | `covered-by-story` | `implemented` | 7.3 | — |
| 9 | Contextual document upload on entities | both | `covered-by-story` | `missing` | 6.3 | CAP-014 |
| 10 | Knowledge base dashboard as entry point | both | `covered-by-story` | `implemented` | 3.1 | — |
| 11 | Dedicated settings and configuration screen | design-goals | `covered-by-story` | `missing` | 12.4 | CAP-034 |
| 12 | Publishing configuration view | both | `covered-by-story` | `missing` | 9.1 | CAP-021 |
| 13 | Keyboard access to all functionality | both | `covered-by-story` | `partial` | 12.7 | CAP-037 |
| 14 | Arrow-key navigation between graph entities | ux-spec | `spec-only` | `missing` | 12.7 | CAP-037 |
| 15 | Light, dark and high-contrast schemes | both | `covered-by-story` | `partial` | 12.1 | CAP-031 |
| 16 | Screen-reader support with ARIA live regions | both | `covered-by-story` | `partial` | 12.7 | CAP-037 |
| 17 | Visible focus indicators | both | `covered-by-story` | `partial` | 12.7 | CAP-037 |
| 18 | Minimum 4.5:1 contrast ratio | ux-spec | `spec-only` | `unverified` | 12.7 | CAP-037 |
| 19 | Click targets at least 44×44px | ux-spec | `spec-only` | `unverified` | 12.7 | CAP-037 |
| 20 | Keyboard alternatives for drag operations | ux-spec | `spec-only` | `missing` | 12.7 | CAP-037 |
| 21 | Breakpoints at 320/768/1024/1400px | ux-spec | `spec-only` | `missing` | 12.2 | CAP-032 |
| 22 | Mobile single-panel with tab switching | ux-spec | `spec-only` | `missing` | 12.2 | CAP-032 |
| 23 | Read-only graph on mobile | ux-spec | `covered-by-story` | `missing` | 12.2 | CAP-032 |
| 24 | Unidentified Flying Concept dashed-border state | ux-spec | `spec-only` | `partial` | 5.1 | CAP-049 |
| 25 | Untyped relationship dashed line with "?" label | ux-spec | `spec-only` | `partial` | 5.1 | CAP-049 |
| 26 | Toast notifications for important changes | ux-spec | `spec-only` | `missing` | 8.1 | CAP-045 |
| 27 | Collaboration cursors with user initials | ux-spec | `covered-by-story` | `partial` | 8.1 | CAP-019 |
| 28 | Presence avatars in the corner | ux-spec | `covered-by-story` | `implemented` | 8.1 | — |
| 29 | Todo priority indicators and progress tracking | ux-spec | `covered-by-story` | `missing` | 7.3 | CAP-018 |
| 30 | Black and white palette with pastel type accents | both | `visual-token` | `partial` | — | — |
| 31 | Inter for UI, Crimson Text for user content | ux-spec | `visual-token` | `partial` | — | — |
| 32 | Lucide icon set | ux-spec | `visual-token` | `implemented` | — | — |
| 33 | 8px spacing base and 12-column grid | ux-spec | `visual-token` | `partial` | — | — |
| 34 | Property sidebar fixed at 320px | ux-spec | `visual-token` | `partial` | 0.5.1 | — |
| 35 | Minimum resolution 1400×900 | design-goals | `spec-only` | `implemented` | — | — |

35 normative UX requirements. Visual tokens are marked `partial` where the POC made a different but deliberate
choice; none of them generate backlog items. Rows that name a concrete value but
also carry a capability (row 4, the snap grid) are tagged by the *capability* they
imply, not by the value.

## Post-MVP ideas (explicitly out of scope in the PRD)

All 31 bullets from `sources/prd/out-of-scope-ideas-post-mvp.md`. The PRD itself
placed these beyond the MVP, so none becomes a backlog item. They are recorded so
that "skip nothing" is literally true, and so that later requests can be
recognised as long-known ideas rather than new discoveries.


### Advanced Query Capabilities

*Out of scope by the PRD itself. Not backlog.*

| # | Idea |
|---|---|
| 1 | Complex query builder interface for advanced knowledge graph exploration |
| 2 | Query templates and saved queries |
| 3 | Query result visualization options |

### Advanced Analytics

*Out of scope. Partially echoed by issue #50 (published wiki filters and analyses).*

| # | Idea |
|---|---|
| 4 | Knowledge graph analytics and metrics |
| 5 | Usage pattern analysis |
| 6 | Content quality scoring and recommendations |

### Extended Collaboration Features

*Out of scope. Activity timelines overlap story 8.1.*

| # | Idea |
|---|---|
| 7 | User activity timelines and contribution metrics |
| 8 | Collaborative editing sessions with voice/video communication |

### Enhanced AI Integration

*Out of scope, and strictly beyond the Epic 7 gaps already recorded.*

| # | Idea |
|---|---|
| 9 | Automated knowledge graph construction from large document sets |
| 10 | Semantic similarity search across knowledge bases |
| 11 | AI-driven knowledge gap identification and recommendations |
| 12 | Automated knowledge base quality assessment |

### External System Integration

*Out of scope. Issue #79 (OKF export) is a POC-originated subset.*

| # | Idea |
|---|---|
| 13 | API for third-party applications to access knowledge base data |
| 14 | Integration with external knowledge sources and databases |
| 15 | Webhook support for triggering external actions based on knowledge changes |
| 16 | Import/export capabilities for additional formats |

### Advanced Publishing Features

*Out of scope until Epic 9 exists at all.*

| # | Idea |
|---|---|
| 17 | Custom themes and branding for published knowledge bases |
| 18 | Interactive guided tours of published knowledge |
| 19 | Embeddable knowledge graph components for external websites |
| 20 | Presentation mode for knowledge sharing sessions |

### Mobile Application

*Out of scope. Distinct from story 12.2 responsive web.*

| # | Idea |
|---|---|
| 21 | Full-featured mobile applications (iOS/Android) |
| 22 | Offline editing capabilities |
| 23 | Mobile-optimized graph visualization |

### Enterprise Features

*Out of scope. SSO overlaps the rejected Authentik approach.*

| # | Idea |
|---|---|
| 24 | Single sign-on (SSO) integration |
| 25 | Advanced audit logging and compliance features |
| 26 | Custom roles and fine-grained permissions |
| 27 | Multi-tenant deployment options |

### Accessibility Enhancements

*Out of scope. Distinct from story 12.7 baseline compliance.*

| # | Idea |
|---|---|
| 28 | LLM-supported voice/speech interface for people with reduced eyesight |
| 29 | Advanced screen reader optimizations |
| 30 | Keyboard-only navigation improvements |
| 31 | Alternative input method support |

**Total: 31 post-MVP ideas across 9 groups. None enter `backlog.yaml`.**

