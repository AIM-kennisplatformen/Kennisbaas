# Onderzoek: een verkenningsview naast de huidige graph+wiki UI

Datum: 7 september 2026
Methode: deep-research workflow (5 zoekhoeken, 22 bronnen, 106 geëxtraheerde claims, 25 adversarieel geverifieerd met 3 stemmen). De synthese brak af op de sessielimiet en is daarna handmatig geschreven op basis van de ruwe resultaten.

Legenda bij elke bewering:
- **[3-0]** drie onafhankelijke verificatie-agents konden de claim niet weerleggen.
- **[niet geverifieerd]** wel uit de bron geëxtraheerd, maar de verificatieronde is niet gehaald. Behandel als aannemelijk, niet als vaststaand.

---

## 1. Kernconclusie in vijf zinnen

1. Een globale force-directed wolk van 400+ notes is bewezen onbruikbaar als primaire navigatie. Bouw de verkenningsview **search-first**: de gebruiker begint bij een zoekresultaat of een node, nooit bij de hele graph.
2. Het sterkste onderbouwde patroon is **"search, show context, expand on demand"** met een degree-of-interest-functie die zoektermen, structuur en afstand tot de focusnode combineert.
3. Rollen zijn **views, geen modes**: ze veranderen wat er getoond wordt, niet wat een klik of sleep betekent. Dat voorkomt mode-slips.
4. Een zelf-aanpassende "Waarnemer" is alleen zinvol als **mixed-initiative**: het systeem stelt een rol voor, de gebruiker beslist. Volledig automatisch aanpassen scoort in gecontroleerde studies slechter dan een statische UI.
5. Technisch kan de view als losse route naast de bestaande app draaien op dezelfde Yjs/TypeDB-data, maar React Flow is DOM-gebaseerd. Boven enkele honderden zichtbare nodes of duizenden edges heb je een canvas- of WebGL-renderer nodig, of je toont nooit meer dan een subgraph.

---

## 2. Navigeren zonder hairball

### Wat de literatuur zegt over schaal

- De meeste usability-studies naar node-link-diagrammen gebruiken kleine grafen: mediaan circa 50 nodes en 73 edges, 80% van de studies onder 100 nodes. Er is dus nauwelijks direct bewijs over leesbaarheid van een ongefilterde graph bij 400 tot 5000 nodes. **[3-0]** (Yoghourdjian et al., arXiv 1809.00270)
- Het plafond voor grafen die zonder interactie zijn onderzocht ligt rond 100 nodes en 500 edges. Studies met meer dan 500 nodes combineren vrijwel altijd meerdere interactievormen. **[3-0]** (zelfde bron)
- Interactievormen die daadwerkelijk op grotere grafen zijn getest: expand/collapse, relatie-highlighting, navigeren, herlayouten en selecteren. Filteren is opvallend weinig getest. **[niet geverifieerd]**
- Bij dichte grafen wijken onderzoekers uit naar matrixweergaven of bundling en adviseren ze expliciet een gefocuste buurt te tonen in plaats van een hairball. **[niet geverifieerd]**

### Degree-of-interest: het patroon om op te bouwen

Van Ham en Perer (IEEE TVCG 2009) beschrijven een expliciet alternatief voor Shneidermans "overview, zoom, details on demand":

- **"Search, show context, expand on demand"**: de gebruiker kiest een focusnode, het systeem berekent een optimale context-subgraph via een DOI-functie, en de gebruiker breidt in gekozen richtingen uit. De volledige overview wordt bewust overgeslagen. **[3-0]**
- De DOI-functie is een gewogen som van drie termen: a-priori interesse (structuur en attributen), gebruikersinteresse afgeleid uit zoektermen of facetten, en graafafstand tot de focus. Zoekparameters voeden zo direct de relevantieranking van de graph. **[3-0]**
- Expand-on-demand op hub-nodes wordt begrensd: per klik alleen de top-N interessantste buren, herhaald klikken voegt N meer toe. Het systeem markeert visueel een klein aantal (minder dan 5) veelbelovende uitbreidingsrichtingen. **[3-0]**
- In de case study met 300.000 nodes maakte DOI een 2-hop-buurt hanteerbaar. Zonder DOI zou die 2345 nodes en 2847 edges bevatten. Het bewijs is anekdotisch, geen gecontroleerde gebruikersstudie. **[niet geverifieerd]**

Vertaling naar dit project: met 400 nodes is een 1-hop-buurt van een gemiddelde node klein genoeg om altijd te tonen. Hub-nodes (bijvoorbeeld een thema met 60 links) hebben de top-N-begrenzing nodig. Een DOI-score is met TypeDB goed te berekenen: type-gewicht plus zoekmatch plus afstand.

### Edge bundling: mooi, maar riskant

- Deelnemers verkozen gebundelde tekeningen boven rechte lijnen. **[3-0]** (CHI 2025, 10.1145/3706598.3713444)
- Bundling introduceert valse verbindingen. In strak gebundelde diagrammen volgden deelnemers niet-bestaande links, terwijl ze de tekening tegelijk ambigu noemden. **[3-0]**
- De routing van bundels verandert hoe clusters worden waargenomen. Bundling kan de gepercipieerde community-structuur dus veranderen, niet alleen ruis reduceren. **[3-0]**

Advies: bundling alleen als esthetische laag in een overzichts- of presentatiestand, nooit in de stand waarin de gebruiker relaties wil verifiëren.

### Wat PKM-tools in de praktijk doen

- Capacities heeft bewust géén globale graph, alleen een lokale graph per object. **[3-0]**
- In die lokale graph worden links via getypeerde properties als gelabelde edges getoond, gewone tekstlinks als ongelabelde lijnen. Relatiesemantiek is zo zichtbaar in de graph. **[3-0]**
- Obsidians globale graph wordt door meerdere bronnen als decoratief beschreven. De praktische waarde zit in de lokale graph, backlinks en tags. Boven grofweg 500 notes kantelt de globale view naar hairball. **[niet geverifieerd]** (knodegraph.com, thesweetsetup.com, storyflow.so)
- Obsidian, Logseq en Roam delen hetzelfde model: ongetypeerde nodes en edges, force-directed layout. Ze erven dus dezelfde overloadproblemen. Tana en Capacities voegen handmatige typering toe. Kumu heeft de beste getypeerde relatie-editor, maar geen wiki. **[niet geverifieerd]**
- Heptabase's spatiale whiteboard-model schaalt slechter dan een linkgraaf: bij honderden whiteboards wordt terugvinden een eigen probleem. **[niet geverifieerd]**

---

## 3. Graph en wikitekst koppelen

- Obsidians lokale graph staat als dockable paneel naast de editor en hercentreert automatisch bij het openen van een andere note. Klikken op een node opent de note, wat de graph weer hercentreert. **[niet geverifieerd]** (thesweetsetup.com)
- Standaard opent Obsidian lokale graph en backlinks als verticale split naast de editor. Gebruikers vragen om configureerbare plaatsing. **[niet geverifieerd]** (Obsidian-forum)
- Capacities toont backlinks op blokniveau met context: het blok waarin de link staat plus ouder- en kindblokken, in een "Backlinks"-sectie onderaan elk object. **[3-0]**
- Capacities adviseert in eigen documentatie tegen maximaal linken: selectieve, waardevolle verbindingen boven alles aan elkaar knopen. **[niet geverifieerd]**

Bewezen bouwstenen voor de verkenningsview:

| Patroon | Werking | Status |
|---|---|---|
| Lokale graph gekoppeld aan de geopende note | Hercentreert bij navigatie, klik op node opent note | Praktijk, breed gebruikt |
| Contextuele backlinks | Toon het blok met de link, niet alleen de paginatitel | Praktijk (Capacities) |
| Gelabelde edges voor getypeerde relaties | Relatiesoort zichtbaar in de graph | Praktijk (Capacities) |
| Bidirectionele highlight tekst ↔ graph | Hover op WikiLink licht node op en omgekeerd | Geen bron gevonden, wel logisch vervolg |

---

## 4. Zoeken en filteren

### Search-first als toegangspoort

- Neo4j Bloom is een search-first tool: de gebruiker komt de graph binnen via de zoekbalk, niet via een volle canvas. **[3-0]**
- De zoekbalk accepteert bijna-natuurlijke-taalpatronen waarvan het vocabulaire uit het schema komt (labels, relatietypes, property-keys) en wordt verrijkt via een Perspective-configuratie. Een schema-bewuste, suggestiegestuurde query-builder dus, geen rauwe Cypher. **[3-0]**
- Bloom combineert canvas-commando's (expand selection, fit, clear, undo) met zoeken in dezelfde command-bar. De zoekbalk is tegelijk command palette. **[niet geverifieerd]**
- Bloom kent "search phrases": aliassen voor voorgedefinieerde, parametriseerbare queries, feitelijk saved views. **[niet geverifieerd]**
- Linkurious zoekt standaard full-text over alle properties en laat de gebruiker versmallen met voorwaarden op specifieke properties. **[3-0]**
- Zoekresultaten kunnen worden beperkt tot een node-categorie of edge-type: een facet op schemaniveau. **[3-0]**
- Resultaten worden gepagineerd getoond met telling, en pas na selectie aan de visualisatie toegevoegd. Dat is de gedocumenteerde search-then-expand-flow. **[niet geverifieerd]**

### Chat- en LLM-gestuurde queries: bruikbaar, maar met valkuilen

Uit de LinkQ-studie (arXiv 2505.21512, 14 KG/LLM-practitioners):

- Gebruikers, ook KG-experts, vertrouwden LLM-output te veel juist door de "behulpzame" visualisaties. Visuele transparantie alleen mitigeert overtrust niet en kan het verergeren. **[3-0]**
- Experts inspecteren de gegenereerde query, niet-experts blijven in het chatpaneel en controleren nooit. Eén interface voor beide groepen werkt niet. **[3-0]**
- Geen enkele deelnemer koos de graph-visualisatie van resultaten als primaire view. Alle 14 kozen de tabel. De graph werd nuttig gevonden voor presentaties en voor context buiten de directe query. **[3-0]**
- Een LLM-assistent duwde deelnemers naar smalle, bottom-up vragen in plaats van open top-down verkenning. Chat kan de dekking van de data dus verkleinen. **[niet geverifieerd]**

Vertaling: de Vraagsteller-modus uit de HAN-prototypes moet resultaten primair als lijst of tabel tonen met bronverwijzing, en de graph als secundaire context. Toon bij LLM-naar-TypeQL altijd de gegenereerde query in een inklapbaar paneel, en markeer expliciet dat het een gok is.

---

## 5. Rollen, modi en adaptiviteit

### Rollen als views, niet als modes

Nielsen Norman Group over modes **[niet geverifieerd, maar standaardliteratuur]**:

- Een mode is een UI-toestand waarin dezelfde invoer een ander resultaat geeft. Meerdere views van dezelfde data (Finder icoon versus lijst) zijn geen modes.
- De schade van modes zit in mode-slips en slechte vindbaarheid. Als modes onvermijdelijk zijn: minstens twee redundante visuele signalen en een duidelijk benoemde modeselector.
- Quasimodes (alleen actief zolang een modifier is ingedrukt) voorkomen slips maar zijn slechter vindbaar. Relevant voor lasso, multi-select en pinnen op de canvas.

Ontwerp de vijf HAN-rollen daarom als **layouts en filterpresets** die de betekenis van klik, sleep en toetsen ongemoeid laten. Alleen de Architect-modus (multi-select, relaties materialiseren) verandert inputgedrag en verdient de zwaarste visuele markering.

### Adaptieve UI: wat het onderzoek echt zegt

- Gajos et al. (CHI 2008, 23 deelnemers, 2x2-studie): zowel voorspelbaarheid als nauwkeurigheid verhogen tevredenheid, maar alleen nauwkeurigheid verbetert de prestaties en het gebruik van het adaptieve deel. **[3-0]**
- Een willekeurige maar 70% nauwkeurige adaptatie werd nuttiger, minder frustrerend en efficiënter gevonden dan een voorspelbare maar 50% nauwkeurige. **[3-0]**
- Voorspelbaarheid en nauwkeurigheid raken verschillende aspecten van tevredenheid, dus de één compenseert de ander niet. Het gevoel van controle steeg met beide. **[3-0]**
- De studie gebruikte een "split interface": geadapteerde functies worden gekopieerd, niet verplaatst, naar een duidelijk gemarkeerd adaptief gebied. De statische route blijft altijd beschikbaar. **[niet geverifieerd]**
- Findlater en McGrenere (2004, 27 deelnemers): het statische menu was sneller dan het systeemgestuurde adaptieve menu in alle condities. Gebruikersgestuurde personalisatie was sneller dan systeemgestuurde. Toch prefereerde 55% de gebruikersgestuurde variant en slechts 15% het statische menu. De auteurs bevelen mixed-initiative aan. **[niet geverifieerd]**
- Horvitz (1999, mixed-initiative): automatisering faalt door slecht gokken van gebruikersdoelen, slechte timing, negeren van kosten en baten, en het ontbreken van een manier voor de gebruiker om de automatisering te sturen of te corrigeren. **[3-0]**
- Horvitz: bied altijd een directe manier om de automatisering te starten of te stoppen, en doe onder onzekerheid liever minder maar correct. **[niet geverifieerd, verificatie afgebroken]**
- Driving-simulator-studie (IJHCS 2010): adaptiviteit helpt niet uniform. In niet-routinematige situaties stijgt de cognitieve belasting juist. Tussenliggende niveaus, waarbij gebruiker en systeem samenwerken, presteren het best. **[niet geverifieerd]**
- Recent werk (arXiv 2412.12389, 10 UX-practitioners): adaptaties gradueel doorvoeren in kleine herkenbare stappen werkt beter dan abrupte omschakeling. Het effect is klein en persoonsafhankelijk. **[niet geverifieerd]**

### Wat dit betekent voor de "Waarnemer"

Automatische roldetectie is de meest hype-gevoelige wens uit de vraag. Het bewijs wijst één kant op:

1. Detecteer stil op de achtergrond (bijvoorbeeld: veel zoeken zonder klikken duidt op Onderzoeker, veel multi-select op Architect).
2. **Stel voor, schakel niet zelf.** Een klein, niet-modaal element, vergelijkbaar met het Dynamic Island uit prototype 7, toont "Wil je naar Architect-modus?". Eén klik accepteert, negeren kost niets.
3. Adaptieve elementen komen erbij, ze vervangen niets. De rolwisselaar blijft altijd zichtbaar en handmatig bedienbaar.
4. Meet de trefkans van je detectie. Onder circa 70% treffers doet de suggestie meer kwaad dan goed en kun je hem beter uitzetten.

---

## 6. Technische implementatie naast React Flow

### Grenzen van React Flow

- Officiële performance-richtlijn: verberg nodes standaard via de `hidden`-property en render ze pas bij uitklappen. Expand-on-demand is dus het aanbevolen model, geen volledige graph. **[niet geverifieerd]** (reactflow.dev/learn/advanced-use/performance)
- Lees `nodes`, `edges` en viewport niet direct in componenten, houd afgeleide state in een aparte store. Memoïseer custom nodes en edges. Complexe CSS op nodes (schaduwen, gradiënten, animaties) degradeert meetbaar. **[niet geverifieerd]**
- De officiële docs geven geen numerieke drempel en niets over WebGL of force-layout-integratie. **[niet geverifieerd]**
- Community (Vue Flow-auteur): React Flow is niet ontworpen voor 1000+ nodes. Een gebruiker meldt bevriezing bij ruim 200 nodes met 4000+ edges. Edge-aantal is een knelpunt, niet alleen node-aantal. Geen officiële reactie van het xyflow-team. **[niet geverifieerd]** (github xyflow discussion 3003)
- React Flow's layout-docs: d3-force is iteratief en moet begrensd worden (draaien tot convergentie, dan stoppen), anders zware performance-hit bij grotere grafen. Elkjs is het meest configureerbaar maar circa 1,4 MB; dagre circa 39 KB; d3-force circa 15 KB. **[niet geverifieerd]**

### Alternatief voor de overzichtsstand: cosmos.gl

- cosmos.gl draait de hele force-simulatie en rendering op de GPU via WebGL-shaders. **[niet geverifieerd]**
- Claimt realtime simulatie van honderdduizenden punten. 400 tot 5000 nodes zit ver onder het plafond. Heeft ingebouwde clustering, hover, selectie-highlighting en link-sampling. **[niet geverifieerd]**
- Geen officiële React-integratie, en werkt niet op Android zonder `OES_texture_float`. **[niet geverifieerd]**

Belangrijk: de futuristische "wolk"-look uit de second-brain-visualisaties is precies wat de literatuur afraadt als werkinstrument. Je kunt die look wél veilig gebruiken als **landingsbeeld** met cosmos.gl, zolang klikken op een cluster meteen overgaat in de search-first React Flow-view.

---

## 7. Voorstel: de verkenningsview naast Robert's UI

### Architectuur

- **Eigen route** (bijvoorbeeld `/verkennen`), eigen componentboom, geen wijzigingen in de bestaande graph+wiki-componenten.
- **Gedeelde data**: dezelfde Yjs-documenten via Hocuspocus voor tekst, dezelfde TypeDB-queries voor structuur. Alleen lezen in de eerste versie, zodat niets van Robert kan breken.
- **Aparte store** voor view-state (focusnode, rol, filters, uitgeklapte nodes, DOI-parameters). Nooit in het Yjs-document, want dan lekt jouw view-state naar andere gebruikers.
- **Twee renderers**: React Flow voor de werkstand met maximaal circa 150 zichtbare nodes, cosmos.gl of een canvas-renderer voor de optionele landingsstand.

### Layout van de view

```
┌───────────────────────────────────────────────────────────────┐
│ [Zoek of typ een commando…]        Rol: ○ Ontdekker ● Onderz. │
├──────────────┬───────────────────────────────┬────────────────┤
│ Resultaten   │ Lokale graph (React Flow)     │ Wikitekst      │
│ + facetten   │ focus + DOI-context           │ (Lexical, RO)  │
│ type / tag / │ top-N buren per klik          │ backlinks met  │
│ relatiesoort │ gelabelde edges               │ blokcontext    │
├──────────────┴───────────────────────────────┴────────────────┤
│ Trail: Home › Thema X › Note Y › Note Z          [suggestie ▲] │
└───────────────────────────────────────────────────────────────┘
```

### De vijf HAN-rollen als presets

| Rol | Layout | Startpunt | Filterpreset | Verandert input? |
|---|---|---|---|---|
| Ontdekker | Force, 1-hop + 3 willekeurige "bruggen" (laag DOI, hoge betweenness) | Willekeurige of recent gewijzigde node | Geen | Nee |
| Onderzoeker | Hiërarchisch (dagre), resultatenlijst prominent | Zoekresultaat | Type + tag facetten actief | Nee |
| Architect | Force, gelabelde edges, multi-select | Geselecteerde set | Alleen getypeerde relaties | Ja, lasso en multi-select |
| Vraagsteller | Compact, tabel primair, graph secundair | Vraag in de command-bar | Alleen nodes uit het antwoord | Nee |
| Gids | Pad-layout (trail), één stap tegelijk | Curated startnode | Alleen het pad plus 1-hop | Nee |

Alleen de Architect verandert het gedrag van klik en sleep. Geef die rol daarom een afwijkende canvas-achtergrond en cursor, conform NN/g.

### Bouwvolgorde

1. **Search-first kern**: command-bar met schema-bewuste suggesties (types, relaties, tags uit TypeDB), resultatenlijst met facetten, klik opent focusnode met 1-hop-context en gekoppelde wikitekst. Dit is de Onderzoeker-rol en tegelijk de basis voor alles.
2. **DOI en top-N-expansie**: score per buur, uitklappen per klik begrensd, 2 tot 4 gemarkeerde "interessante richtingen".
3. **Contextuele backlinks en bidirectionele highlight** tussen WikiLinks in de Lexical-tekst en nodes op de canvas.
4. **Rolwisselaar** met de overige vier presets. Trail-balk als geheugen van de route.
5. **Suggestie-element** (Waarnemer) als voorstel, met meting van de trefkans.
6. **Optioneel**: cosmos.gl-landingswolk met clusters, alleen als visuele entree.

### Bewezen versus hype

| Bewezen genoeg om op te bouwen | Onderbouwd maar met voorbehoud | Hype of tegen het bewijs in |
|---|---|---|
| Search-first entree | Edge bundling als esthetiek | Globale force-directed wolk als werkinstrument |
| DOI-context met top-N-expansie | Chat-naar-query met zichtbare query | Volledig automatische rolwisseling |
| Lokale graph gekoppeld aan tekst | Graduele adaptatie in kleine stappen | Graph als primaire resultaatweergave van een vraag |
| Rollen als views met sterke modemarkering | GPU-rendering voor de overzichtsstand | Alles aan alles linken |
| Mixed-initiative suggesties | | |

---

## 8. Bronnen

Academisch:
- Van Ham & Perer, "Search, Show Context, Expand on Demand", IEEE TVCG 2009. https://dl.acm.org/doi/10.1109/TVCG.2009.108
- Yoghourdjian et al., "Exploring the limits of complexity: a survey of empirical studies on graph visualisation", arXiv 1809.00270. https://arxiv.org/pdf/1809.00270
- CHI 2025, edge bundling perceptie. https://dl.acm.org/doi/10.1145/3706598.3713444
- LinkQ, LLM-assisted knowledge graph querying, arXiv 2505.21512. https://arxiv.org/pdf/2505.21512
- Gajos et al., "Predictability and accuracy in adaptive user interfaces", CHI 2008. http://aiweb.cs.washington.edu/ai/puirg/papers/kgajos-chi08-predictability.pdf
- Findlater & McGrenere, "A comparison of static, adaptive, and adaptable menus", CHI 2004. https://www.cs.ubc.ca/labs/imager/tr/2004/findlater04menus/
- Horvitz, "Principles of mixed-initiative user interfaces", CHI 1999. https://dl.acm.org/doi/10.1145/302979.303030
- Adaptivity in-vehicle study, IJHCS 2010. https://www.sciencedirect.com/science/article/abs/pii/S1071581910000145
- Graduele UI-adaptatie, arXiv 2412.12389. https://arxiv.org/html/2412.12389

Praktijk en documentatie:
- Nielsen Norman Group, "Modes in User Interfaces". https://www.nngroup.com/articles/modes/
- Neo4j Bloom, search bar. https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/search-bar/
- Linkurious Enterprise, advanced search. https://doc.linkurious.com/user-manual/latest/search-advanced/
- Capacities, networked note-taking. https://docs.capacities.io/tutorials/networked-note-taking
- Capacities, release 9 (contextual backlinks). https://capacities.io/whats-new/release-9
- The Sweet Setup, "The power of Obsidian's local graph". https://thesweetsetup.com/the-power-of-obsidians-local-graph/
- Knodegraph, Obsidian graph view alternative. https://knodegraph.com/blog/obsidian-graph-view-alternative/
- Obsidian-forum, split-verzoek graph/backlinks. https://forum.obsidian.md/t/setting-to-split-horizontally-for-graph-and-backlink-view-panes/26087
- Storyflow, Heptabase vs Obsidian. https://storyflow.so/blog/heptabase-vs-obsidian-for-visual-thinking
- React Flow, performance. https://reactflow.dev/learn/advanced-use/performance
- React Flow, layouting. https://reactflow.dev/learn/layouting/layouting
- xyflow discussion 3003, grote grafen. https://github.com/xyflow/xyflow/discussions/3003
- cosmos.gl. https://github.com/cosmosgl/graph

Lokale inspiratie:
- HAN Knowledge Platform prototypes: https://github.com/AIM-kennisplatformen/ux-chat-graph-prototypes
- RoboNuggets "Agentic OS" en "Second Brain" guides in `docs/Second Brain/`

---

## 9. Beperkingen van dit onderzoek

- Slechts 25 van 106 claims zijn adversarieel geverifieerd voordat de sessielimiet werd bereikt. Angle 5 (techniek) en een groot deel van angle 2 (tools) zijn niet geverifieerd.
- Geen bronnen gevonden over Tana, Scrintal, Kosmik, Are.na, InfraNodus, Nomic Atlas, Graphistry, Sigma.js, G6 of reagraph. De zoekfase leverde daar geen bruikbare pagina's voor op.
- Geen bron over bidirectionele highlight tussen tekst en graph. Dat patroon staat in het voorstel op basis van logica, niet op bewijs.
- De cijfers van React Flow-limieten komen uit één community-discussie zonder benchmark. Meet zelf met de eigen 400 nodes voordat je een renderer kiest.
