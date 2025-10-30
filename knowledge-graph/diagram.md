# Knowledge Graph Visualization

## Full Graph Diagram

```mermaid
graph TB
    %% Musicians (IDs 1-12)
    1["Luna Rivers<br/>(musician)"]
    2["Max Thunder<br/>(musician)"]
    3["Aria Chen<br/>(musician)"]
    4["Jake Morrison<br/>(musician)"]
    5["Sophie Blake<br/>(musician)"]
    6["Marcus Stone<br/>(musician)"]
    7["Elena Frost<br/>(musician)"]
    8["Tyler Quinn<br/>(musician)"]
    9["Nina Santos<br/>(musician)"]
    10["Oliver Webb<br/>(musician)"]
    11["Zara Knight<br/>(musician)"]
    12["Dylan Cross<br/>(musician)"]
    
    %% Songs (IDs 13-22)
    13["Midnight Dreams<br/>(song)"]
    14["Electric Hearts<br/>(song)"]
    15["Storm Rising<br/>(song)"]
    16["City Lights<br/>(song)"]
    17["Lost in Time<br/>(song)"]
    18["Shadow Dance<br/>(song)"]
    19["Neon Skies<br/>(song)"]
    20["Wildfire<br/>(song)"]
    21["Velvet Rain<br/>(song)"]
    22["Starlight Avenue<br/>(song)"]
    
    %% Bands (IDs 23-26)
    23["The Neon Collective<br/>(band)"]
    24["Crimson Echo<br/>(band)"]
    25["Stellar Drift<br/>(band)"]
    26["The Midnight Society<br/>(band)"]
    
    %% Genres (IDs 27-29)
    27["Rock<br/>(genre)"]
    28["Jazz<br/>(genre)"]
    29["Electronic<br/>(genre)"]
    
    %% Instruments (IDs 30-34)
    30["Guitar<br/>(instrument)"]
    31["Piano<br/>(instrument)"]
    32["Drums<br/>(instrument)"]
    33["Bass<br/>(instrument)"]
    34["Saxophone<br/>(instrument)"]
    
    %% Musician-Band Relationships
    1 -->|member of| 23
    2 -->|founded| 23
    3 -->|member of| 24
    4 -->|member of| 24
    5 -->|former member of| 25
    6 -->|member of| 26
    
    %% Musician-Instrument Relationships
    1 -->|plays| 30
    2 -->|plays| 32
    3 -->|specializes in| 31
    4 -->|plays| 30
    5 -->|plays| 33
    6 -->|masters| 34
    7 -->|plays| 31
    8 -->|plays| 30
    9 -->|plays| 34
    10 -->|plays| 32
    11 -->|plays| 31
    12 -->|plays| 30
    
    %% Musician-Song Relationships
    1 -->|wrote| 13
    2 -->|composed| 14
    3 -->|performed vocals on| 15
    5 -->|wrote| 17
    6 -->|composed| 18
    7 -->|wrote| 19
    8 -->|performed| 20
    9 -->|composed| 22
    
    %% Band-Song Relationships
    23 -->|recorded| 13
    23 -->|performed| 14
    24 -->|released| 15
    24 -->|recorded| 16
    26 -->|performed| 18
    25 -->|recorded| 21
    
    %% Song-Genre Relationships
    13 -->|classified as| 29
    14 -->|belongs to| 29
    15 -->|classified as| 27
    16 -->|belongs to| 28
    17 -->|classified as| 28
    18 -->|in style of| 28
    19 -->|classified as| 29
    20 -->|belongs to| 27
    21 -->|classified as| 27
    22 -->|in style of| 29
    
    %% Band-Genre Relationships
    23 -->|plays| 29
    24 -->|specializes in| 27
    25 -->|plays| 27
    26 -->|explores| 28
    
    %% Musician-Musician Relationships
    1 -.->|collaborated with| 7
    3 -.->|mentored| 9
    6 -.->|influenced| 10
    2 -.->|collaborated with| 8
    11 -.->|toured with| 12
    
    %% Genre-Genre Relationships
    27 -.->|influenced| 28
    28 -.->|evolved into| 29
    
    %% Styling
    classDef musicianStyle fill:#e1f5ff,stroke:#0066cc,stroke-width:2px
    classDef songStyle fill:#fff4e1,stroke:#ff9900,stroke-width:2px
    classDef bandStyle fill:#ffe1f5,stroke:#cc0066,stroke-width:2px
    classDef genreStyle fill:#e1ffe1,stroke:#009900,stroke-width:2px
    classDef instrumentStyle fill:#f5e1ff,stroke:#9900cc,stroke-width:2px
    
    class 1,2,3,4,5,6,7,8,9,10,11,12 musicianStyle
    class 13,14,15,16,17,18,19,20,21,22 songStyle
    class 23,24,25,26 bandStyle
    class 27,28,29 genreStyle
    class 30,31,32,33,34 instrumentStyle
```

## Graph Statistics

- **Total Entities**: 34 nuggets
  - Musicians: 12
  - Songs: 10
  - Bands: 4
  - Genres: 3
  - Instruments: 5

- **Total Relationships**: 53
  - Musician → Band: 6
  - Musician → Instrument: 12
  - Musician → Song: 8
  - Band → Song: 6
  - Song → Genre: 10
  - Band → Genre: 4
  - Musician ↔ Musician: 5
  - Genre → Genre: 2

## Legend

- **Blue nodes** = Musicians
- **Orange nodes** = Songs
- **Pink nodes** = Bands
- **Green nodes** = Genres
- **Purple nodes** = Instruments
- **Solid arrows** = Direct relationships
- **Dashed arrows** = Peer relationships (musician-musician, genre-genre)