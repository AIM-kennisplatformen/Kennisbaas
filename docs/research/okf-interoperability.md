# OKF-interoperabiliteit voor Kennisbaas

Datum: 11 december 2026. Dit is een ontwerp- en onderzoeksnotitie, geen implementatie of verklaring dat Kennisbaas al OKF ondersteunt. Het eigen YAML-overdrachtsformaat staat in het [import/export-ontwerp](../../plans/knowledgebase-import-export.md).

## Advies

Ondersteun OKF als leesbaar uitwisselingsformaat naast het eigen YAML-formaat. Exporteer OKF v0.3 en maak twee garanties expliciet:

- Gewoon OKF draagt conceptdocumenten, vrije concepttypen, Markdown en ongetypeerde gerichte verwijzingen over.
- Een apart geversioneerd Kennisbaas-profiel draagt ook het gekozen schema, de exportscope, expliciete conceptidentiteit, posities, getypeerde attributen en de pijlenadministratie over. Dat profiel gebruikt OKF-extensies en een niet-verborgen YAML-asset. Het is geen onderdeel van de OKF-standaard.

Beloof geen verliesvrije KB-rondreis via alleen standaard-OKF. OKF v0.3 heeft geen standaard voor getypeerde relaties, pijlidentiteit, tegengestelde labels, `flipped_direction`, posities of KB-schemadefinities. Getypeerde relaties zijn expliciet uitgesteld. [S1 §12.2][s-version]

## Bronnen en versiegrens

De normatieve basis is [SPEC.md, versie 0.3, vastgezet op commit `527e81aff55992be21507e97004286789126f88c`][s-spec]. De [commitgeschiedenis van SPEC.md][s-history] wijst deze revisie van 18 november 2026 aan als de laatste wijziging van de specificatie op de onderzoeksdatum. De repository stond toen op `dfef2d1572aba0f9a1b7d305f6cf02836b62cce1`. De vastgezette specificatie voorkomt dat een bewegende `main`-link ongemerkt de betekenis van deze notitie verandert.

Google kondigde v0.3 op [19 november 2026][s-google] aan. De aankondiging verklaart de achtergrond, maar de specificatie beslist over conformiteit. De repository zit nu onder de zelfstandige organisatie `open-knowledge-format`.

De officiële [Ossie-usecase][s-ossie] is een nuttig voorbeeld van een uitbreiding voor domeinmodellen en fragmenten. De repository zegt uitdrukkelijk dat usecases boven op de kern liggen en geen onderdeel van de specificatie zijn. De velden `semantic_model` en `semantic_model_version` uit die usecase zijn dus geen standaard-OKF-velden. [S3][s-usecases]

## 1. Wat een OKF-bundle precies is

Een bundle is een directoryboom. Eén concept is één UTF-8-bestand met extensie `.md`, YAML-frontmatter en een Markdown-body. De concept-ID is het pad binnen de bundle zonder `.md`, bijvoorbeeld `concepts/recept`. Er is geen verplicht `id`-veld. Een hernoeming verandert dus de standaardidentiteit. [S1 §§2–4][s-spec]

Een consumer onderscheidt bestanden als volgt:

| Bestand | Normatieve behandeling |
|---|---|
| Niet-gereserveerd `.md`-bestand met frontmatter en niet-lege `type` | Concept |
| `.md` zonder frontmatter of zonder `type` | Geen concept; overslaan, eventueel waarschuwing |
| Bestand zonder `.md`-extensie | Asset, bijvoorbeeld afbeelding, YAML-schema of code |
| `index.md` en `log.md`, op ieder directoryniveau | Gereserveerd; nooit een concept, ook niet met `type` |
| Bestand of directory waarvan de naam met `.` begint | Geen onderdeel van de bundle |

Consumers lezen alleen onder de bundleroot en volgen geen symlink die daarbuiten uitkomt. Een link naar een asset, directory of gewoon Markdown-bestand mag bestaan, maar maakt daarvan geen concept. [S1 §§3.1–3.2][s-structure]

### Frontmatter en verplichte velden

Het bestand begint met een regel die exact `---` is. De eerstvolgende exacte `---`-regel sluit het blok. De inhoud moet een YAML 1.2-mapping met het core schema zijn. Producers mogen geen dubbele keys schrijven; consumers mogen die afwijzen. Eigen YAML-tags zijn afgeraden. Quote tekst die op een boolean of getal lijkt, in het bijzonder `okf_version: "0.3"`. [S1 §4][s-documents]

| Plaats | Verplicht | Niet verplicht |
|---|---|---|
| Gewoon concept | Alleen `type`, een niet-lege korte string | `title`, `description`, `resource`, `tags`, bodykoppen, provenance, trust en lifecycle |
| Entry in `sources` | `resource` | `id`, titel en credibility-signalen |
| Mapping `generated` | `by` | `at`; de betekenis is wel de laatste inhoudelijke wijziging |
| Entry in `verified` | `by` én `at` | Overige metadata |
| Concept met exact `type: Attested Computation` | Ook `runtime` | De overige computation-velden |
| Entry in computation-`parameters` | `name` en `type` | `required`, standaard `false` |
| Bundleroot `index.md` | Geen verplicht metadata-veld | `okf_version`, `title`, `description`, `license` |

`type` heeft geen centrale taxonomie. Een consumer moet onbekende typen accepteren. `title` mag ontbreken; de consumer mag dan een titel uit de bestandsnaam maken. Een lege body heeft geen verplichte secties om alsnog toe te voegen. De conventionele koppen `Schema`, `Examples` en `Computation` zijn geen algemeen documenttemplate. De extra regels voor `Attested Computation` zijn geen manier om gewone KB-attributen te modelleren. [S1 §§4.1–4.2, 5.1–5.2, 10.2][s-spec]

De body gebruikt CommonMark, aangevuld met GFM-tabellen en voetnoten in `[^label]`-vorm. Producers horen niet afhankelijk te zijn van andere Markdown-extensies. Een ongewijzigde KB-body met `[[wikilinks]]` is daarom geen interoperabele linkexport. [S1 §§4.2, 6.1][s-links]

### Consumers zijn tolerant, de producer blijft precies

De formele bundleconformiteit verlangt dat aanwezige frontmatter in `.md`-bestanden als mapping parseert en aanwezige gereserveerde bestanden hun eigen regels volgen. Ontbrekende optionele velden, onbekende typen, onbekende extensies, gebroken links en ontbrekende indexen zijn geen reden om een bundle af te wijzen. [S1 §11][s-conformance]

Voor bestaande velden gelden bovendien deze leesregels:

- `null`, `""` en `[]` tellen als afwezig.
- Voor `tags`, `sources`, `verified` en `parameters` moet één item ook als een lijst van één item worden geaccepteerd. Een scalar `tags` is één tag, niet een komma-gesplitste lijst.
- Een familie-entry zonder zijn verplichte keys wordt genegeerd, bij voorkeur met een waarschuwing.
- Onbekende vocabularywaarden blijven behouden. Een onbekende `status` telt niet als `stable` en wordt uitgesloten bij selectie van actuele kennis.

Deze tolerantie verandert een ontbrekende `type` niet in een concept. Een importpreview moet onderscheid maken tussen een niet-concept, een genegeerde metadata-entry en een werkelijk onleesbaar frontmatterblok. [S1 §§3.2, 11.2][s-conformance]

## 2. Links, paden en de standaardgraaf

### Betekenis van een link

Een standaard Markdown-link, inline of reference-style, van concept A naar concept B betekent een ongetypeerde gerichte relatie A → B. De tekst eromheen kan voor mensen zeggen dat A van B afhangt, maar er is geen machineleesbaar relatietype in de link. `[[target]]` en de KB-vorm `[[display|target]]` zijn geen OKF-links. Alleen de directoryboom geeft impliciete parent/child-structuur; links doen dat niet. [S1 §§2, 6.1][s-links]

De bundlegraph heeft twee soorten gerichte verbindingen:

1. Een bodylink naar een ander concept in dezelfde bundle.
2. Een standaard-padveld dat naar een concept in dezelfde bundle resolveert, vanuit het concept dat het veld bevat.

De standaard-padvelden zijn `resource`, `sources[].resource`, `computation`, `executor.resource`, `attester.resource` en `superseded_by`. Een `sources[].resource` mag ook een niet-navigeerbare scopebeschrijving zijn, zoals een populatie query's. Dat is geen lokaal bestandspad. `license` op de bundleroot mag een SPDX-expressie of een pad naar een licentiebestand zijn; een rootindex is zelf geen concept. [S1 §§5.1, 6.2, 6.4, 8.1][s-paths]

Standaard-OKF specificeert geen zelfstandig edge-record, edge-ID of regel die meerdere linkvoorkomens tussen dezelfde concepten bewaart als parallelle KB-pijlen. Twee hyperlinks zijn geen draagbaar bewijs van twee afzonderlijke domeinrelaties. [S1 §§2, 6.4, 12.2][s-spec]

### Resolutie

Links en standaard-padvelden gebruiken dezelfde regels. [S1 §6][s-paths]

| Waarde in `concepts/a.md` | Betekenis |
|---|---|
| `https://example.org/b` | Absolute URI door de scheme |
| `/concepts/b.md` | Vanaf de bundleroot, niet vanaf de host-filesystemroot |
| `b.md` of `./b.md` | Relatief aan `concepts/` |
| `../references/bronnen.yaml` | Relatief aan `concepts/`, dus asset onder `references/` |
| `../../buiten.md` | Buiten de bundleroot, dus extern; niet lokaal lezen |

Beide in-bundle padvormen moeten werken. Paden zijn hoofdlettergevoelig. Producers horen geen bestanden te maken die alleen door hoofdlettergebruik verschillen. URI-reserveringen en spaties in bestandsnamen moeten correct percent-encoded worden, bijvoorbeeld `mijn%20concept.md`. Een scheme bepaalt dat iets een absolute URI is, niet dat de importer die URI mag ophalen of uitvoeren. [S1 §6][s-paths]

Bij percent-encoding moeten URI-componenten eerst uit elkaar worden gehaald. Een letterlijke `#` in een bestandsnaam is bijvoorbeeld `%23`, geen fragmentgrens. Decodeer niet herhaaldelijk. Controleer na veilige padresolutie opnieuw dat de uiteindelijke bestemming onder de bundleroot blijft, ook bij symlinks. De componentregels komen uit [RFC 3986 §§2.4 en 3][s-rfc]; de beperking tot de bundleroot komt uit OKF.

### Fragmenten

OKF bepaalt of een link naar een concept verwijst door het doel zonder `#fragment` te resolven. `/concepts/b.md#achtergrond` verwijst voor die standaardgraaf dus naar concept `concepts/b`, niet naar een afzonderlijk concept met ID `concepts/b#achtergrond`. De kern schrijft geen heading-slugalgoritme of namespace voor attributen en relaties voor. [S1 §6.1][s-links]

De officiële Ossie-usecase voegt zelf een `#<kind>:<name>`-conventie voor items in modelassets toe. Dat is een uitbreiding op plain OKF, niet een algemene standaard voor KB-identiteit. [S4, sectie "A fragment names an entity inside the target"][s-ossie]

Voor KB-export daarom afzonderlijke bestanden voor afzonderlijke concepten gebruiken. De native YAML-conventie `[label](#concept-<local-id>)` uit het [eigen overdrachtsontwerp](../../plans/knowledgebase-import-export.md) moet worden omgezet naar bijvoorbeeld `[label](/concepts/c17.md)`. De native documentfragmenten letterlijk overnemen zou in OKF naar het huidige bestand verwijzen, niet naar het bedoelde andere concept.

### Querystrings

OKF verwijst naar RFC 3986 en staat dus URI references met een querycomponent toe. RFC 3986 onderscheidt pad, `?query` en `#fragment`. Een query kan deel uitmaken van de identiteit van een resource en mag niet stilzwijgend uit een externe URL worden verwijderd. [S1 §6][s-paths]; [RFC 3986 §3.4][s-rfc-query]

De OKF-tekst zegt expliciet dat een fragment bij conceptdetectie wegvalt, maar geeft geen vergelijkbare regel voor lokale doelen zoals `b.md?view=graph`. De lokale querysemantiek is daardoor niet volledig vastgelegd. Noem `?id=...` of `?type=...` dus niet een standaard-OKF-identiteit of relatietypering.

Voorgestelde KB-profielregel: exporteer interne conceptlinks zonder querystrings. Een importer bewaart een querydragende link als tekstuele URI, toont zo nodig een waarschuwing en maakt er niet stilzwijgend een KB-pijl of expliciete conceptbinding van. Dat is een conservatieve profielkeuze, geen extra eis aan alle OKF-bundles.

Gebroken links blijven toegestaan in standaard-OKF. Een KB-import mag ontbrekende eindpunten melden, maar mag daarom niet beweren dat de hele OKF-bundle non-conformant is. Het eigen KB-profiel mag wel strengere eisen stellen aan de pijlen die het zelf claimt volledig over te dragen. [S1 §§6.1, 11.2][s-conformance]

## 3. Extensies, ZIP en manifests

### Waar extensies mogen staan

Producers mogen frontmatterkeys op ieder niveau toevoegen, ook binnen standaardmappings en lijstentries. Consumers mogen onbekende keys niet afwijzen. Een producer die een bestaand bestand wijzigt, moet onbekende keys behouden. Toekomstige OKF-versies zullen geen keys definiëren die met `x-` beginnen. De aanbevolen naam is `x-<producer>-<name>`, zonder centraal register. [S1 §4.1][s-documents]

Gebruik dus bijvoorbeeld `x-kennisbaas-concept` en `x-kennisbaas-manifest`, niet kale top-level namen als `position`, `arrows` of `schema` die later met de standaard kunnen botsen. Bundlerootextensies zijn toegestaan in de frontmatter van `index.md`, maar gelden niet automatisch voor ieder concept. Een pad in een eigen extensie krijgt alleen de bedoelde betekenis als het KB-profiel die zelf definieert; het is niet automatisch een standaard-padveld of standaardgraafedge. [S1 §§4.1, 6.2, 8.1][s-spec]

Een YAML- of JSON-bestand kan ook als asset in de bundle zitten. Een niet-verborgen directory `kennisbaas/` is daarvoor geschikt. `.kennisbaas/` is ongeschikt omdat dot-directories geen deel van de bundle zijn. Een willekeurige YAML-asset wordt niet vanzelf ingelezen als frontmatter, schema, relatiebestand of manifest. Het profiel moet vindplaats, schema en versie vastleggen. De verplichting om onbekende frontmatterkeys bij edits te bewaren is ook geen algemene garantie dat iedere exporter alle onbekende assets naar een nieuw bundleformaat kopieert. [S1 §§3.2, 4.1][s-spec]

### Wat ZIP wel en niet standaardiseert

OKF staat een gitrepository, een subdirectory in een grotere repository en een tar- of ZIP-archief van de directory toe. Git is aanbevolen, maar niet verplicht. [S1 §3][s-structure]

Er is geen standaard manifestbestand, archive-extensie, MIME-type, checksumbestand, vereist wrapperdirectorypatroon of verplichte volgorde van ZIP-entries in v0.3. Het standaardmechanisme voor bundlemetadata is een optionele `index.md` op de bundleroot. Die kan `okf_version`, `title`, `description` en `license` bevatten. Ook zonder index is een bundle toegestaan. Dit is een afbakening van wat de zelfbeschreven volledige v0.3-specificatie definieert, niet een verbod op extra assets. [S1 §§1, 3, 8, 11][s-spec]

Voor Kennisbaas is de volgende verpakking daarom een profielconventie:

```text
index.md
concepts/c1.md
concepts/c2.md
kennisbaas/manifest.yaml
```

Exporteer die bestanden direct onder de gekozen archiefroot. Laat root-`index.md` verwijzen naar `kennisbaas/manifest.yaml` via `x-kennisbaas-manifest`. Andere geldige OKF-bundles kunnen een andere layout hebben; behandel onze exportconventie niet als universele importvereiste.

`index.md` is op alle niveaus gereserveerd. Alleen de rootindex mag frontmatter hebben; een subdirectoryindex heeft die niet. Een producer die de rootindex regenereert, moet de bestaande frontmatter behouden. `log.md` heeft geen frontmatter en groepeert entries onder datums in `YYYY-MM-DD`-vorm. Gebruik deze namen dus niet voor gewone KB-conceptbestanden. [S1 §§3.1, 8–9][s-index]

De extractor moet een onveilig archief blokkeren, onder meer bij padtraversal, absolute filesystempaden, symlink-escape, dubbele genormaliseerde bestemmingen en buitensporige decompressie. Dit zijn importermaatregelen, geen door OKF vastgelegde ZIP-wireconventies.

## 4. Mapping naar Kennisbaas

De KB-kant gebruikt concepttypen, `concept_uuid`, label, beschrijving, `position_x` en `position_y`. Het schemacatalogusmodel beschrijft attribuuttypen, verplichtheid, meervoudigheid en presentatiemetadata. Pijlen hebben de rollen `source` en `target`, `label_forward`, `label_backward`, `description`, `flipped_direction` en typeafhankelijke attributen. Zie [de modelschemacatalogus](../../backend/app/models/schemas.py). De huidige UI/clipboardcontracten staan één pijl per ongeordend conceptpaar toe en geen self-loop; het uitwisselingsontwerp moet dus geen import van willekeurige multigrafen beloven.

| KB-gegeven | Standaard-OKF | Aanvulling in KB-profiel |
|---|---|---|
| Concept | Eén `.md`-conceptbestand | Lokaal transfer-ID voor verwijzingen binnen de export, los van runtime-UUID |
| Concepttype | `type`, vrije string | Exact KB-type-ID binnen het expliciet gekozen ondersteunde schema |
| Label | `title` | Bewaren van onderscheid tussen ontbrekende titel en exact KB-label waar dat relevant is |
| Beschrijving | `description` als de inhoud bij de eenregelige samenvattingsbetekenis past | Exacte KB-waarde apart wanneer die daarvan afwijkt |
| Wiki | Markdown-body | Interne bindingen gecontroleerd vertalen, zonder bytegelijkheid te beloven |
| Wikiverwijzing naar een concept | Standaardlink naar diens `.md` | Alleen aantoonbaar interne verwijzingen tot conceptbinding promoveren |
| Getypeerde pijl | Geen standaardrecord; hoogstens verliesgevende ongetypeerde linkprojectie | Eén expliciet record met eigen lokaal ID, type, fysieke eindpunten, beide labels, flipwaarde en attributen |
| Conceptpositie | Geen standaardveld | Exacte canvascoördinaten en plaatsingsstatus via `position` en `unplaced` |
| Getypeerde data | Vrije extensiemappings kunnen YAML-waarden bevatten, maar geen KB-domeinschema | Dezelfde attribuutwaarden als in native YAML; het gekozen KB-schema bepaalt type en meervoudigheid |
| Schema, opties, kleuren, templates | Geen standaard KB-schema | Schemakeuze `music`, `culinary` of `demand`; presentatiemetadata volgt dat ondersteunde schema, geen import van willekeurige uitvoerbare schema's |
| Hele KB versus fragment | Geen standaard exportscope | Scope en de gekozen grensstrategie in manifest |
| Geschiedenis en samenwerking | Git en optionele `log.md` zijn geen KB-journal | Niet overdragen als herstelbare CRDT- of journalhistorie |

OKF-`resource` is de canonieke URI van het onderliggende beschreven object. Gebruik dit niet als generiek opslagvak voor een KB-transfer-ID of canvaspositie. Evenmin zijn `sources` een willekeurige pijlenlijst, `tags` een typesysteem of `parameters` algemene getypeerde conceptattributen. [S1 §§4.1, 5.1, 10.2][s-spec]

### Voorgesteld KB-profiel en eigenaarschap

Het [native YAML-ontwerp](../../plans/knowledgebase-import-export.md) blijft eigenaar van de overdrachtssemantiek. Een OKF-profiel hoort dezelfde scope-, schema- en grensregels toe te passen, niet een tweede definitie van een KB te introduceren. De volgende namen zijn een concreet profielvoorstel, geen bestaande OKF-standaard:

- Root-`index.md` declareert `okf_version: "0.3"`, `x-kennisbaas-profile: "1"` en `x-kennisbaas-manifest: /kennisbaas/manifest.yaml`.
- De manifestasset bevat profielversie, `scope: knowledgebase | fragment`, `schema: music | culinary | demand`, de mapping van lokale concept-ID's naar documentpaden en de expliciete pijlenlijst. Net als native staat `name` alleen bij een hele KB en `subset_values` alleen bij een hele subset-enabled KB. Er is geen tweede kopie van de wiki in dit bestand.
- Ieder concept bewaart eigen profieldata onder `x-kennisbaas-concept`, met het lokale `id`, `position: {x, y}`, eventueel `unplaced` en `attributes`. `type` en `title` blijven de algemeen leesbare velden. Het profiel legt vast hoe de exacte native `label` en `description` worden gerepresenteerd wanneer standaardvelden die waarden niet volledig kunnen dragen.
- Pijlen staan uitsluitend in de profielmanifestadministratie. Een profielimporter maakt geen extra pijlen uit bodylinks of standaard-padvelden en dedupliceert de getypeerde administratie niet op een Markdown-link.
- De body is alleen de wiki, in de afgesproken standaard-Markdownprojectie. Voeg daar geen gegenereerde relatielijst aan toe. Er hoeft dan bij import niets op basis van een kopnaam of tekstheuristiek te worden weggestript.

Gebruik bij export een expliciete padmapping, bijvoorbeeld `c1 → concepts/c1.md` en `c2 → concepts/c2.md`. Leid het pad niet af van de titel. De manifestmapping, `x-kennisbaas-concept.id` en het document moeten bij profielimport overeenkomen. Hernoemde of ontbrekende bestanden zijn dan detecteerbare profielproblemen, geen reden om willekeurig op titel te koppelen. De standaard-OKF-concept-ID blijft `concepts/c1`; `c1` is alleen het lokale KB-transfer-ID. De native header `format: kennisbaas.graph`, `version: 1` beschrijft het eigen YAML-formaat en is geen vervanging van OKF-`okf_version`.

De manifestpijlen gebruiken dezelfde velden als native: `id`, `type`, `source`, `target`, `label_forward`, `label_backward`, `flipped_direction`, `description` en `attributes`. De pijlen-ID's en concept-ID's zijn beide lokaal aan de overdracht. Voor het muziekschema bewaart een profiel bijvoorbeeld `musician.birth_year` en `instrument.instrument_category` in de getypeerde conceptattributen en een verbindende `generic_arrow` als manifestrecord, niet als vrije frontmatterkey of verzonnen standaardrelatietype.

Dit kiest bewust voor helder eigenaarschap boven een completere standaardgraaf. Een generieke OKF-reader ziet de wiki en haar standaardlinks, maar niet iedere KB-pijl. Een tabel met pijlmetadata in proza zou leesbaar zijn, maar geen interoperabele getypeerde graaf opleveren. Wie later ook gegenereerde pijl-links wil exporteren, moet eerst een ondubbelzinnig gemarkeerde gegenereerde sectie en de bijbehorende importregels toevoegen; dat is niet de hier gekozen profieldefinitie.

Bewaar fysieke `source` en `target` én `flipped_direction` afzonderlijk. Een flip omzetten in alleen het verwisselen van eindpunten verliest de oorspronkelijke velden en kan de betekenis van de twee labels veranderen. De profielimport past de huidige KB-beperkingen toe. Extra parallelle pijlen of self-loops in een vreemde bundle vragen een expliciete importfout of keuze, niet stilzwijgend samenvoegen.

### Wikitekst en identiteit

De huidige duurzame wikitekst gebruikt titelgebaseerde `[[display|target]]`-links. UUID-bindingen bestaan tijdens de live sessie, maar zijn geen blijvend adresseringscontract in de opgeslagen Markdown. Het [persistence-ADR](../adr/0001-journal-first-collaboration-persistence.md) belooft duurzame semantische waarden, niet oorspronkelijke CRDT-historie.

Daaruit volgt voor de voorgestelde overdracht:

1. Vertaal alleen ondubbelzinnig gebonden interne verwijzingen naar hun conceptbestand. Laat gewone externe Markdownlinks gewone links blijven.
2. Neem in een fragment geen verwijzing naar een niet-meegenomen concept als stille opdracht om dat concept te zoeken, op te halen of aan te maken. Volg de inert-tekststrategie uit het native ontwerp.
3. Bij import kan een expliciete bestandsbinding alleen duurzaam KB-wikigedrag opleveren als de bestaande titelgebaseerde opslag dat eenduidig kan vertegenwoordigen. Dubbele of ongeschikte titels worden geen duurzaam unieke binding door ze eenmalig een ID te geven.
4. Beloof semantische wiki-overdracht waar representabel, geen identieke bytes, Lexical-editorstaat, samenwerkingsgeschiedenis of altijd behouden UUID-bindingen.

Een eigen ongewijzigde raw-wikikopie naast een bewerkbare body zou twee concurrerende waarheden maken. Dit voorstel gebruikt de body als tekstbron en legt geen byte-exacte reservekopie vast.

## 5. Klein geldig standaard-OKF-voorbeeld

Dit voorbeeld gebruikt alleen de standaard. Er zijn geen verplichte titelkoppen in de conceptbody's en geen manifest nodig.

`index.md`:

```markdown
---
okf_version: "0.3"
title: Muziekvoorbeeld
description: Twee concepten over Miles Davis en zijn instrument.
---

# Concepten

- [Miles Davis](concepts/c1.md)
- [Trumpet](concepts/c2.md)
```

`concepts/c1.md`:

```markdown
---
type: musician
title: Miles Davis
---

Miles Davis speelt [Trumpet](c2.md).
```

`concepts/c2.md`:

```markdown
---
type: instrument
title: Trumpet
---

De trompet is een koperblaasinstrument.
```

De standaardgraaf bevat `concepts/c1 → concepts/c2`. De links in `index.md` maken geen indexconcept. Er volgt geen KB-relatietype, omgekeerd label, positie of fysieke pijlidentiteit uit dit voorbeeld. `musician` en `instrument` zijn toegestane typewaarden zonder centrale registratie. [S1 §§3.1, 4.1, 6.4][s-spec]

## 6. Verlies en ondersteunde versies

| Overdracht | Wat het ontwerp kan beloven | Wat niet volgt |
|---|---|---|
| KB → gewoon OKF | Concepten, titels, typen en representabele wiki met standaardlinks | Volledige pijlenadministratie, schema, posities of duurzame interne UUID-bindingen |
| Gewoon OKF → KB | Leesbare concepten en wiki; importpreview voor onbekende typen en velden | Dat iedere standaardlink een bedoelde KB-pijl is |
| KB → KB-profiel → KB | Semantische overdracht van de in het profiel vastgelegde graph/schema/layout en representabele wiki | Bytegelijkheid, oorspronkelijke database-ID's, editorstaat, CRDT/journalhistorie |
| KB-profiel → vreemde tool → KB-profiel | Alleen wat die tool aantoonbaar behoudt | Dat alle assets en profielsemantiek een nieuwe export overleven |

Bij gewone OKF-import kiest de gebruiker het doelschema. Koppel bekende typen aan het doelschema en bied voor onbekende typen expliciet een ander type of een ongetypeerd concept aan. Vertaal oplosbare links tussen geïmporteerde documenten naar wikilinks, niet naar pijlen. De huidige [wiki-editorconfiguratie](../../hocuspocus-server/src/lexical/editor-config.js) registreert geen tabel-, voetnoot- of afbeeldingsnodes. Meld daarom in de preview wat niet in de KB-projectie past, inclusief niet-ondersteunde metadata en assets. Laat de bronbundle ongemoeid. Wie later een editor bouwt die het bestaande OKF-bestand wijzigt, moet onbekende frontmatterkeys behouden, ook in geneste mappings. Deze import belooft geen archief van het oorspronkelijke OKF-bestand.

Een import- of exportpreview hoort een verliesrapport per lokaal concept-ID, pijlen-ID of bestandspad te geven, met veld en reden. Meld concreet onbekende typen, weggelaten profielattributen, ontbrekende posities, niet-representeerbare wikibindingen, geneutraliseerde grenslinks en niet-ondersteunde pijlen. Toon ook wanneer de profielmanifestasset ontbreekt. Een groene melding "geldige OKF" zegt alleen iets over de standaard, niet dat al deze KB-gegevens meegaan.

### Versiebeleid

1. Schrijf bij iedere export expliciet `okf_version: "0.3"` in de rootindex. Pin de implementatie tegen de genoemde specificatierevisie en houd de KB-profielversie daarvan gescheiden.
2. Lees v0.3 volgens de eigen regels. Gebruik bij standaard-padvelden in v0.3 geen stille fallback naar de bundleroot als een relatief pad niet bestaat.
3. Lees v0.2, v0.1 en bundles zonder versie via een benoemde legacy-importmodus. Voor een standaard-padveld zonder leidende `/` mag de consumer eerst de bestandsrelatieve locatie proberen en pas bij mislukken de bundleroot. De fallback geldt niet als algemene herschrijving van alle bodylinks.
4. De legacy-modus mag `timestamp` als voorganger van `generated` lezen als `generated` ontbreekt, en een oude bodysectie `# Citations` als provenance lezen. Laat een gewone wiki met die kop bij de profielimport niet automatisch verdwijnen. De body blijft de wiki.
5. Probeer een onbekende OKF-versie best-effort te lezen, zoals de standaard aanbeveelt, met een zichtbare waarschuwing en zonder een verliesvrije importgarantie. Een onbekende of ongeldige KB-profielversie mag niet als ondersteund profiel worden ingelezen. Bied dan alleen expliciete standaardimport aan of meld dat de profielimport niet kan.

Voor 1.0 mag ook een minorversie breaking changes hebben. Vanaf 1.0 zijn minorversies additief. Vrijgegeven normatieve tekst hoort alleen via een nieuwe versie te veranderen. [S1 §12][s-version]

### Trustmetadata correct houden

Zelfs als Kennisbaas die informatie nog niet als eigen domeinvelden toont, mag een profielontwerp de standaardvelden niet verkeerd interpreteren:

- Alleen `verified`-events op of na `generated.at` tellen mee voor het trustniveau. Als `generated` ontbreekt, tellen de events zonder die tijdsdrempel. Alleen een `human:`-actor kan `human-reviewed` geven; `team:` is daarvoor niet genoeg.
- Een inhoudelijke wijziging vraagt bijgewerkte generatiegegevens als het document die metadata bijhoudt. Een export op zichzelf is geen menselijke verificatie. Een importer mag geen review of bron verzinnen.
- `status` ontbrekend betekent `stable`; een onbekende status niet. `superseded_by` heeft alleen betekenis bij `deprecated`.
- Alleen `stale_after` bepaalt de standaardversheidsgrens. Een onparsebare waarde is niet fresh. De standaard accepteert RFC 3339-datums en datetijden, inclusief date-only als start van die dag in UTC, maar geen datetijd zonder offset.
- Een concept met een executor of attester mag niet automatisch worden uitgevoerd bij import. Het overdragen van code of een URI is geen uitvoeringsautorisatie. Claim een berekende waarde nooit als attested zonder de vereiste runtime en attester en een werkelijk geslaagde controle.

De trust-, lifecycle- en computationregels staan in [S1 §§5, 7 en 10–11][s-spec]. De aanbeveling om bij import niets uit te voeren is een veiligheidskeuze voor Kennisbaas, geen door OKF voorgeschreven importer-runtime.

## 7. Google-specifieke interoperabiliteit

Een geldige OKF v0.3-bundle en een bewezen rondreis door Google Knowledge Catalog zijn verschillende claims. De actuele [previewhandleiding voor Data Agent Kit][s-catalog] noemt nog een OKF v0.2-layout met `bundle/`, `_links.yaml` en een door `kcmd` beheerde `catalog.yaml`. De [Metadata as Code-layoutdocumentatie][s-kcmd-docs] beschrijft inmiddels v0.3-discovery, met Google-eigen `x-kcmd`-residu en `_links.yaml`. Die bestanden zijn Catalog-conventies, geen verplichte standaard-OKF-manifests.

De uitgebrachte [`@google-cloud/kcmd` 0.2.6-layoutcode][s-kcmd-release] ontdekt Markdownbestanden, geen willekeurige YAML-assets. De code heeft bovendien een eigen mapping van root-`index.md` naar een `agents`-catalogentry en uitzonderingen voor bestaande `log.md`-entries met `x-kcmd`-metadata. Dat zijn adapterregels. Ze veranderen niet de normatieve OKF-regel dat `index.md` en `log.md` geen concepten zijn.

Hieruit volgt geen garantie dat `kennisbaas/manifest.yaml`, onze getypeerde pijlen of iedere `x-kennisbaas-*`-waarde een Catalog-push/pull overleven. Documenteer voor Google dus het afzonderlijke doelproduct, de geteste CLI-versie en welke velden en assets de adapter daadwerkelijk bewaart. Claim tot zo'n gerichte rondreistest alleen standaard-OKF-export, niet verliesvrije Google Catalog-integratie. Tijdens dit onderzoek zijn geen Catalog-acties of push/pull-tests uitgevoerd.

De officiële [`validate.py`][s-validator] en [`scan.py`][s-scanner] zijn nuttige hulpmiddelen, geen vervanging van de specificatie of een volledige interoperabiliteitstest. De validator onderscheidt errors, warnings en info; `--strict` maakt warnings fataal, ook waar de bundle standaardconform mag blijven. Beide scripts gebruiken PyYAML. De validator benoemt zelf YAML 1.1-gedrag en past de loader onder meer voor timestamps aan; dat is geen algemene YAML 1.2-coregarantie. Linkcontroles gebruiken regex in plaats van een volledige CommonMark-parser. Gebruik hun uitvoer dus adviserend en test een productie-importer rechtstreeks tegen de normatieve YAML-, Markdown- en padresolutieregels.

## Bronnen

- S1. [Normatieve OKF v0.3-specificatie, vastgezette revisie][s-spec].
- S2. [Google Cloud, "What's new in OKF v0.3", 19 november 2026][s-google].
- S3. [Officiële repository over de niet-normatieve status van usecases][s-usecases].
- S4. [Officiële Ossie-usecase met fragmentconventie, vastgezette revisie][s-ossie].
- S5. [RFC 3986, URI-componenten, percent-encoding en query/fragment][s-rfc].
- KB. [Schemas](../../backend/app/models/schemas.py), [persistence-ADR](../adr/0001-journal-first-collaboration-persistence.md) en [voorgesteld native transferontwerp](../../plans/knowledgebase-import-export.md).

[s-spec]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md
[s-history]: https://api.github.com/repos/open-knowledge-format/open-knowledge-format/commits?path=SPEC.md&per_page=1
[s-structure]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#3-bundle-structure
[s-documents]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#4-concept-documents
[s-links]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#61-links-between-concepts
[s-paths]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#6-links-and-paths
[s-index]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#8-index-files
[s-conformance]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#11-conformance
[s-version]: https://github.com/open-knowledge-format/open-knowledge-format/blob/527e81aff55992be21507e97004286789126f88c/SPEC.md#12-versioning
[s-google]: https://cloud.google.com/blog/products/data-analytics/introducing-okf-v0-3
[s-usecases]: https://github.com/open-knowledge-format/open-knowledge-format/blob/dfef2d1572aba0f9a1b7d305f6cf02836b62cce1/README.md#use-cases
[s-ossie]: https://github.com/open-knowledge-format/open-knowledge-format/blob/dfef2d1572aba0f9a1b7d305f6cf02836b62cce1/usecases/ossie/README.md#a-fragment-names-an-entity-inside-the-target
[s-rfc]: https://www.rfc-editor.org/rfc/rfc3986.html
[s-rfc-query]: https://www.rfc-editor.org/rfc/rfc3986.html#section-3.4
[s-catalog]: https://docs.cloud.google.com/knowledge-catalog/docs/curate-context-sets-data-agent-kit
[s-kcmd-docs]: https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/toolbox/mdcode/docs/concept.md
[s-kcmd-release]: https://unpkg.com/@google-cloud/kcmd@0.2.6/build/ts/kcmd/layouts/okf.js
[s-validator]: https://github.com/open-knowledge-format/open-knowledge-format/blob/dfef2d1572aba0f9a1b7d305f6cf02836b62cce1/skills/okf-generate/scripts/validate.py
[s-scanner]: https://github.com/open-knowledge-format/open-knowledge-format/blob/dfef2d1572aba0f9a1b7d305f6cf02836b62cce1/skills/okf-consume/scripts/scan.py
