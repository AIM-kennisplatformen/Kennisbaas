### Het nieuwe schema

```typeql
define

attribute ConceptName, value string;
attribute LinkLabel, value string;
attribute WikiContent, value string;
attribute Domains, value string;
attribute SolutionKinds, value string;

entity Problem,
    owns ConceptName @key,
    owns WikiContent @card(0..1),
    owns Domains @card(1),
    plays Link:Source,
    plays Link:Target;

entity Solution,
    owns ConceptName @key,
    owns WikiContent @card(0..1),
    owns Domains @card(1),
    owns SolutionKinds @card(0..1),
    plays Link:Source,
    plays Link:Target;

relation Link,
    relates Source @card(1), 
    relates Target @card(1), 
    owns LinkLabel @card(1);
```

### Wat is er veranderd, en waarom

1. Sommige attribuutnamen zijn gewijzigd in namen die als zodanig al in de app bestonden:
  - `name` => `ConceptName` (voor problems & solutions)
  - `name` => `LinkLabel` (voor links)
  - `origin` => `Source` (in links) 
  - `destination` => `Target` (in links)
2. Van wiki-pagina's wordt nu verwacht dat ze de solution/problem-`story`, de `notes` en alle url-velden bevatten als onderdeel van de tekstinhoud van de pagina:
  - De standaardpagina voor Problem-knooppunten begint met een kop "**Problem Story**". De gebruiker voegt de verhaaltekst daaronder toe. Hetzelfde geldt voor Solution-knooppunten.  
  - De standaardpagina's voor Problem/Solution-knooppunten hebben ook een kop "**Notes**". De gebruiker voegt eventuele notities daaronder toe (of verwijdert de kop).
  - Externe URL's (d.w.z. links naar webpagina's buiten de kennisbank zelf) worden verwacht deel uit te maken van de tekst van de wiki-pagina, in de vorm van gewone hyperlinks. De standaardpagina's bevatten echter nog wel een sectie genaamd "**References**" om gebruikers eraan te herinneren dat externe links worden gewaardeerd.
  - Op dit moment zijn deze secties in de wiki-pagina's slechts standaardkoppen die gebruikers kunnen negeren of verwijderen. Dit kan in de toekomst strenger worden gemaakt.
3. De 4 linktypes (p-p, p-s, s-p en s-s) zijn vervangen door één enkel type. In dit schema is af te leiden uit de daadwerkelijke bron en bestemming van een link welk type het is. De database zal een berekend veld leveren dat gebruikt kan worden om te filteren op de oorspronkelijke 4 subtypes.
4. De links hebben niet langer hun eigen metadatavelden `notes`, `url-primary` en `url-source`. Dit komt omdat hyperlinks op het web (en dus ook in wiki's) geen metadata bevatten, en gebruikers verwachten die dan ook niet. Als dit een probleem is, zullen we een UI-ontwerp moeten bedenken voor link-metadata (zowel lezen als aanmaken) dat niet tegenintuïtief is voor gebruikers.
5. De cardinaliteiten zijn veranderd:
  - `ConceptName` is een primaire sleutel: verplicht en moet uniek zijn. Meerdere waarden zijn niet langer toegestaan.
  - `LinkLabel` is _niet_ een primaire sleutel: hoeft niet uniek te zijn. Wel verplicht en meerdere waarden zijn ook hier niet langer toegestaan.
  - `Domains` is nu één enkele string. De gebruiker kan meerdere domeinen toevoegen door ze te scheiden met komma's of puntkomma's. Dit zal in de toekomst veranderen, maar het vereist een geavanceerder 'data'-formulier in de front-end (op dit moment kan de UI geen behoorlijk formulier-element leveren voor meervoudige gegevensvelden).
  - Hetzelfde geldt voor `SolutionKinds`, maar deze zijn ook niet-verplicht (in tegenstelling tot `Domains`).

Dit schema is een versimpeling van het daadwerkelijke schema dat door de app wordt gebruikt. De app gebruikt overerving, en heeft extra velden nodig voor id's, posities, omgekeerde labels (voor links), real-time samenwerking en andere administratie. Het schema in de app heeft ook voorzieningen om om te gaan met onvolledige gegevens. Ik heb al deze complicaties met de hand verwijderd. Het bovenstaande schema kan daardoor ongeldig zijn door editing-foutjes die ik heb gemaakt. Mijn excuses daarvoor.


### Journal-first opslag en schemaonderhoud

Elk graafschema bevat naast het domeinschema twee interne entiteiten: `graph_stream` en `graph_applied_batch`, gedefinieerd in `backend/app/typebridge/schema/graph/common/graph_stream.yaml`. `graph_stream` bewaart de onveranderlijke `stream_kb_id`, een persistente `data_epoch`, de toegepaste volgorde `applied_sequence` en `applied_batch_id`. `graph_applied_batch` bewaart toegepaste batch-ID's met hun epoch en volgorde, zodat een herhaalde aanvraag geen nieuwere gegevens overschrijft. Deze metadata staat in dezelfde TypeDB-database als de grafiek.

De entiteiten komen mee met de TypeBridge-migratie van elke graphdatabase (`type-bridge migration apply`). `GraphService.ensure_stream()` maakt het streamrecord eenmalig aan als het nog ontbreekt, zonder de grafiek of wiki's te vervangen. De eerste epoch is een opgeslagen UUID en de eerste toegepaste volgorde is nul. De backend controleert de opgeslagen `stream_kb_id` tegen het register. Een oude batch kan daardoor niet terechtkomen in een andere kennisbank die dezelfde slug gebruikt. De epoch staat los van de tijdelijke Hocuspocus-roomgeneratie.

Hocuspocus projecteert geaccepteerde batches via `POST /internal/knowledgebases/{slug}/delta`. De backend schrijft alleen gewijzigde concepten, pijlen, wiki's en expliciete verwijderingen. Hij schrijft hun checkpoint in dezelfde transactie. Een ontbrekend veld behoudt zijn waarde; `null` wist een optioneel veld; `[]` wist een meervoudig attribuut. Een lege wikitekst wist de inhoud. Ongewijzigde waarden behouden hun `updated_at`. Een gewone pijlwijziging behoudt de relatie-identiteit; een wijziging van het concepttype herstelt de betrokken pijlen binnen dezelfde transactie.

Een batch controleert bestaande concept- en pijl-ID's alleen voor de betrokken records. Nieuwe records worden per concreet type met `insert_many()` geschreven; hun wiki-inhoud gaat mee in dezelfde insert. Pijlrollen hergebruiken concepten die al in de batch geladen of aangemaakt zijn. Veldwijzigingen van één record gebruiken één delete- en één insert-query, zonder de volledige grafiek te hydrateren. Seeds en gewone wijzigingen behouden dezelfde transactie-, retry- en checkpointgaranties.

`GET /internal/knowledgebases/{slug}/graph` leest concepten, pijlen, wiki-inhoud en checkpoint uit één read-transactie. De deltarespons bevat uitsluitend het checkpoint en timings. De oude collaboration-POST voor volledige grafieken en `/wiki/bulk` bestaan niet meer. Seeds en imports gaan via de Hocuspocus-journalcoördinator, niet via een tweede snapshotschrijver.

De [API-scenario's voor schemamigraties](../backend/tests/bdd/features/schema-migrations-api.feature) controleren `flipped_direction` en `is_unplaced` via een gedeeltelijke delta. Na toepassing lezen ze de grafiek opnieuw met GET en controleren ze zowel het opgeslagen veld als het toegepaste checkpoint.

Voor destructief onderhoud en schemawijzigingen moet de backend eerst exclusief eigenaarschap verkrijgen via de service-geauthenticeerde Hocuspocus-controlroute `POST /maintenance/kb-{slug}/acquire`, met de onveranderlijke `kb_id`. Hocuspocus blokkeert nieuwe acceptatie, bewaart de laatste roomwijzigingen, werkt alle eerder geaccepteerde batches bij en verwijdert de geladen room voordat hij een `ownership_id` afgeeft. Dit omvat ook geaccepteerde batches voor rooms die niet geladen zijn. Alleen een room unloaden is onvoldoende.

De backend wacht op dit eigenaarschap zonder een TypeDB-transactie of streamlock vast te houden. Daarna gebruikt hij dezelfde lock per `kb_id` als de deltawriter. Onderhoud eindigt met `POST /maintenance/kb-{slug}/release`, met `kb_id` en `ownership_id`. Als Hocuspocus geen eigenaarschap kan verlenen, begint de backend niet met verwijderen of resetten.

Bij schemaprovisioning van een bestaande database voert de backend de TypeBridge-migratie onder dit eigenaarschap uit en vervangt hij daarna de epoch door een nieuwe opgeslagen UUID. De toegepaste volgorde begint opnieuw bij nul; de grafiek blijft behouden. Oudere epochs worden geweigerd. Kennisbankverwijdering verkrijgt eerst eigenaarschap en verwijdert daarna registerdata en de graphdatabase. De bewaakte testreset verkrijgt eigenaarschap voor alle geregistreerde kennisbanken voordat hij het register en de testdatabases verwijdert. Handmatige onderhoudsscripts moeten hetzelfde protocol volgen.

De opslag- en herstelgarantie staat in [ADR-0001](adr/0001-journal-first-collaboration-persistence.md). Backend- en datamodelwijzigingen vereisen review door Robert Holwerda vóór merge.
