# Goal, Objective and Context

The Knowledge Graph Wiki Tool aims to solve a critical gap in knowledge management tools for domain experts. While traditional wikis offer rich content capabilities but lack structured relationship representation, and graph databases provide powerful relationship modeling but require technical expertise, this tool will combine the strengths of both approaches in an intuitive interface.

**Primary Objective:** Create a web-based platform that enables non-technical domain experts to collaboratively build, visualize, and share interconnected knowledge through an integrated wiki and knowledge graph interface.

**Key Business Goals:**
1. Empower domain experts to create and maintain complex knowledge structures without requiring technical skills
2. Facilitate knowledge discovery through relationship visualization and AI-assisted suggestions
3. Enable real-time collaboration among teams of experts
4. Improve knowledge completeness and quality through structured tracking of information gaps

**Context:**
- Target users are domain experts with specialized knowledge but limited technical expertise
- Users work in collaborative teams where knowledge sharing is essential
- The system must use TypeDB as the backend knowledge graph database
- The interface must be intuitive, minimalistic, and beautiful
- AI assistance must enhance user capabilities without removing user agency or control

This tool will allow users to create wiki pages with rich text and media, while simultaneously building a structured knowledge graph where entities and their relationships are visually represented. The bidirectional synchronization between these views will ensure consistency and provide multiple ways to interact with the same knowledge base.

## Personas

The requirements below are written for two groups. Until September 2026 only the first was described, which is why finding and reading were missing from the functional requirements.

### The maker: a domain expert building a knowledge base

A specialist with deep subject knowledge and limited technical skill, working in a team. They create entities and relationships, write wiki pages, track what is still incomplete, and publish the result. Stories 001 to 032 in `user-stories/` serve this persona.

**What they need:** direct manipulation of the graph, wiki links that create entities, AI suggestions they stay in control of, real-time collaboration, and a to-do list of gaps.

### The reader: a data professional looking for knowledge

An information modeller, data steward, data engineer or policy adviser who did **not** build the knowledge base. They arrive through a link or a search with a concrete question, read what is relevant, and leave. They may come back weeks later. They are not going to learn a graph tool first, and they will not read a picture of everything.

**What they need:**

1. **Search that matches how the work is phrased**, across titles, descriptions and wiki text, with results that state the domain, the type and how connected an entry is.
2. **Filters that combine and are reversible**: domain, type, relation kind, and "only what crosses into another domain". The interface always states what is left after filtering, and one control clears everything.
3. **Reading with context**: the wiki text together with the relations and the immediate neighbourhood, where every relation is one step to the next entry, and a trail records where they have been.
4. **An arrangement that is theirs**: moving entities where they make sense, and finding that arrangement again on a next visit, per knowledge base, without an account and without changing anyone else's view.
5. **No dead ends**: an empty search offers the nearest matches; an entry without wiki text says so and still shows its relations.

Stories [037](../../user-stories/037-data-professional-finding-knowledge.md) and [038](../../user-stories/038-remembered-personal-arrangement.md) serve this persona, and section 12 of the functional requirements states what the platform owes them.

**Why this matters for scope:** a knowledge base that is never read well is only a cost. The reader is also the route to new makers: people join a domain because they found something useful in it first.

*Important:* We annotate each requirement with V0.7, V1, V2, V3 and V?. These are version-indicators.
