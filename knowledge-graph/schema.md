# Music Knowledge Graph Schema

## Overview

This document defines the informal schema for a music knowledge graph. The graph is designed to accommodate incomplete data and flexible relationships between musical entities.

## Core Concepts

### Nugget (Base Entity Type)

All entities in the knowledge graph are "nuggets" - the fundamental building block. A nugget can exist in its raw form or be specialized into one of the concrete entity types.

**Required Attributes:**
- `id` (integer, auto-incremented) - Unique identifier
- `title` (string) - Display name of the entity

**Optional Attributes:**
- `description` (string) - Brief summary or tagline
- `wiki_content` (string, markdown) - Detailed information page with wiki-link support, stored in TypeDB as `concept_wiki_content`
- `position` (object) - Visual position in the graph editor
  - `x` (number) - X coordinate
  - `y` (number) - Y coordinate

**Wiki-Link Syntax:**
- `[[text|target]]` - Link with custom text pointing to target (title or id)
- `[[text]]` - Link where text is the title of the target entity

### Completeness

Entities have certain fields marked as "needed" for completeness. However, incomplete entities are fully supported in the graph - an entity doesn't need to be complete to exist or participate in relationships.

---

## Concrete Entity Types

### 1. Musician

A person who creates or performs music.

**Additional Attributes:**
- `birth_year` (integer) - Year of birth [needed]
- `death_year` (integer, optional) - Year of death if deceased
- `birth_place` (string) - City/country of birth [needed]
- `real_name` (string) - Legal name if different from stage name
- `active_years` (string) - Period of activity (e.g., "1965-present")
- `image_url` (string) - Profile photo URL

**Completeness Criteria:**
- `birth_year` and `birth_place` are needed for a musician to be considered complete

---

### 2. Band

A musical group or ensemble.

**Additional Attributes:**
- `formed_year` (integer) - Year the band was formed [needed]
- `disbanded_year` (integer, optional) - Year the band disbanded
- `origin` (string) - City/country where band originated [needed]
- `members_count` (integer) - Current number of members
- `status` (string) - Current status: "active", "disbanded", "hiatus"
- `image_url` (string) - Band photo or logo URL

**Completeness Criteria:**
- `formed_year` and `origin` are needed for a band to be considered complete

---

### 3. Genre

A category or style of music.

**Additional Attributes:**
- `parent_genre` (string) - Broader genre category
- `emerged_decade` (string) - When the genre emerged (e.g., "1970s") [needed]
- `origins` (string) - Geographic/cultural origins [needed]
- `characteristics` (string) - Key musical characteristics
- `popularity_peak` (string) - When the genre peaked in popularity

**Completeness Criteria:**
- `emerged_decade` and `origins` are needed for a genre to be considered complete

---

### 4. Instrument

A musical instrument or tool for creating music.

**Additional Attributes:**
- `category` (string) - Instrument family: "string", "percussion", "wind", "electronic", "keyboard", etc. [needed]
- `origin_region` (string) - Where the instrument originated
- `first_appeared` (string) - When the instrument was invented/first used
- `range` (string) - Musical range (e.g., "C2-C7")
- `difficulty` (string) - Learning difficulty: "beginner", "intermediate", "advanced", "expert"
- `image_url` (string) - Photo of the instrument

**Completeness Criteria:**
- `category` is needed for an instrument to be considered complete

---

### 5. Song

A musical composition or recording.

**Additional Attributes:**
- `release_year` (integer) - Year of release [needed]
- `duration` (integer) - Length in seconds
- `album` (string) - Album or single name
- `composers` (string) - Who wrote the song
- `lyrics_excerpt` (string) - Notable lyrics snippet
- `recording_location` (string) - Where it was recorded
- `chart_position` (integer) - Highest chart position achieved

**Completeness Criteria:**
- `release_year` is needed for a song to be considered complete

---

## Relationships

Relationships connect any two entities in the graph, regardless of their types.

**Required Attributes:**
- `id` (integer, auto-incremented) - Unique identifier
- `source_id` (integer) - ID of the source entity
- `target_id` (integer) - ID of the target entity
- `label_forward` (string) - Label describing the relationship from source to target
- `label_backward` (string) - Label describing the relationship from target to source

**Optional Attributes:**
- `description` (string) - Brief explanation of the relationship

### Example Relationships

1. **Musician → Band**
   - Forward: "member of"
   - Backward: "has member"
   - Description: "Active member from 1965-1970"

2. **Song → Genre**
   - Forward: "classified as"
   - Backward: "includes"
   - Description: "Primary genre classification"

3. **Musician → Instrument**
   - Forward: "plays"
   - Backward: "played by"
   - Description: "Primary instrument"

4. **Band → Song**
   - Forward: "performed"
   - Backward: "performed by"
   - Description: "Original recording artist"

5. **Genre → Genre**
   - Forward: "influenced"
   - Backward: "influenced by"
   - Description: "Historical influence on development"

6. **Musician → Musician**
   - Forward: "collaborated with"
   - Backward: "collaborated with"
   - Description: "Joint album project in 1972"

---

## Data Integrity Rules

1. **Required Fields**: Only `id` and `title` are truly required for all nuggets
2. **Type Flexibility**: Nuggets can exist without a concrete type
3. **Incomplete Entities**: Entities without "needed" fields are valid and usable
4. **Flexible Relationships**: Any entity can relate to any other entity
5. **Bidirectional Labels**: All relationships must have both forward and backward labels
6. **Wiki Links**: Can reference entities by title (case-sensitive match) or by ID

---

## Design Principles

- **Incremental Completeness**: Data can be added over time without blocking entity creation
- **Type Evolution**: A generic nugget can be specialized into a concrete type later
- **Relationship-Driven**: The graph's value comes from relationships, not just entity attributes
- **Wiki Integration**: The wiki page serves as the primary documentation and can create new entities and new relationships through links.