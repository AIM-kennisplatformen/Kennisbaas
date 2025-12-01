# Music Knowledge Graph - ER Diagram

```mermaid
erDiagram
    Musician {
        int id PK
        string title
        string description
        string wiki
        string type
        int birth_year
        int death_year
        string birth_place
        string real_name
        string active_years
        string image_url
    }

    Band {
        int id PK
        string title
        string description
        string wiki
        string type
        int formed_year
        int disbanded_year
        string origin
        int members_count
        string status
        string image_url
    }

    Genre {
        int id PK
        string title
        string description
        string wiki
        string type
        string parent_genre
        string emerged_decade
        string origins
        string characteristics
        string popularity_peak
    }

    Instrument {
        int id PK
        string title
        string description
        string wiki
        string type
        string category
        string origin_region
        string first_appeared
        string range
        string difficulty
        string image_url
    }

    Song {
        int id PK
        string title
        string description
        string wiki
        string type
        int release_year
        int duration
        string album
        string composers
        string lyrics_excerpt
        string recording_location
        int chart_position
    }

    Musician }|--o{ Band : "member_of"
    Musician }|--o{ Instrument : "plays"
    Musician }|--o{ Musician : "collaborated_with"
    Musician }|--o{ Song : "composed"
    Band }|--o{ Song : "performed"
    Band }|--o{ Genre : "plays_genre"
    Song }|--o{ Genre : "classified_as"
    Genre }|--o{ Genre : "influenced_by"
    Song }|--o{ Instrument : "features"
```

## Attribute Legend

| Attribute | Required | Description |
|-----------|----------|-------------|
| `id` | Yes | Auto-incremented unique identifier |
| `title` | Yes | Display name of the entity |
| `description` | No | Brief summary or tagline |
| `wiki` | No | Markdown content with wiki-link support |
| `type` | No | Entity type discriminator |

## Completeness Requirements

| Entity | Required for Completeness |
|--------|--------------------------|
| Musician | `birth_year`, `birth_place` |
| Band | `formed_year`, `origin` |
| Genre | `emerged_decade`, `origins` |
| Instrument | `category` |
| Song | `release_year` |