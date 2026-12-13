> **Dit prototype is stopgezet.** De Knowledge Cloud (`/cloud.html`, gebouwd uit `cloud.template.html`) bestaat niet meer; `/cloud.html` geeft `404`. De gepubliceerde site vervangt hem: elke kennisbank krijgt een eigen adres met een momentopname die iemand met volledige toegang publiceert. Zie [de specificatie](../plans/published-site-spec.md) en [ARCHITECTURE.md](../ARCHITECTURE.md#published-site-components). De tekst hieronder is historie en beschrijft het prototype zoals het was; bestanden die hij noemt (`build.py`, `cloud.template.html`, `e2e.mjs`) zijn verwijderd.

# Knowledge Cloud — afvinkplan

Verkenningsview voor de DEMAND-kennisgraaf, naast de graph+wiki-editor van Robert.
Doel: domeinen laten zien hoe ze samenhangen, zodat ze federatief kunnen samenwerken.
Bron: `knowledge-cloud/cloud.template.html` · bouwen: `python3 knowledge-cloud/build.py` (schrijft `my-react-flow-app/public/cloud.html`, live op `/cloud.html`) · testen: `node knowledge-cloud/e2e.mjs`
Live: https://claude.ai/code/artifact/148770d6-f86b-4419-bfac-59ebf51480c0 · Branch: `feature/knowledge-cloud-prototype`
Onderbouwing: `docs/research/graph-verkenningsview-onderzoek.md`

## Spelregels (per wijziging, laagdrempelig)

- [ ] Wijziging → `build.py` → `e2e.mjs` groen → Help bijgewerkt → commit → publiceren.
- [ ] Alles wat een gebruiker ziet of merkt krijgt een regel op het tabblad Releases in de Help (nieuwste boven, versie + datum + een naam). Interne zaken en testwerk niet.
- [ ] Nieuwe functie krijgt een user story met Gherkin-criteria in `user-stories/` en een regel in de README-index.
- [ ] Iets dat in een modus niets doet is niet klikbaar en zegt waarom.
- [ ] Een node behoudt altijd domeinkleur en vorm; amber is alleen "focus", een dichte ring is "geselecteerd", een stippelring is "vastgezet".
- [ ] Nooit de hele wolk als werkinstrument: alles begint bij zoeken, een domein of een selectie.

## Gedaan (7–11 september 2026)

- [x] Onderzoeksrapport met 22 geverifieerde claims
- [x] Search-first prototype op de 475 nuggets, één HTML-bestand
- [x] Layouts: Clusters, Problems ↔ Solutions, Distance, Grid, met uitlegregel
- [x] Drie modi als presets: Find, Browse, Follow
- [x] Buurtweergave 1–2 hops met pijlen op alle lagen
- [x] Verbonden-domeinen chips, domeinfilter, relatielijst per domein, badge "n ↔" op ingeklapte domeinen
- [x] Start op het ingeklapte community-overzicht, Cross-cutting in het midden, ring geordend op gedeelde relaties, domeinen openen op hun plek
- [x] Miro-besturing: scroll pant, pinch zoomt, spatie+drag, Select/Hand-gereedschap, zoombalk
- [x] Multiselect met kader en Shift, selectiesamenvatting per domein, groepsverplaatsing
- [x] Vastzetten en loslaten (per stuk, per selectie, alles)
- [x] Spoor: één scrollbare regel, 25 zichtbaar, eerdere stappen op knop, tot 100 stappen
- [x] Inklapbare zijpanelen, light/dark/system, achtergrondmenu
- [x] Performance: sprites, gebundelde lijnen, aparte grondlaag (≈45 ms → ≈2 ms per frame)
- [x] Help als één verhaal met voorbeelden
- [x] e2e-test, inmiddels 100 checks inclusief telefoonrun
- [x] User stories 033–036
- [x] Telefoonlayout met vellen onderaan, aanraakbediening
- [x] Export als afbeelding, light/dark/system, credits
- [x] Live op de demo als /cloud.html
- [x] Stille hints bij een eerste bezoek, met tour-knop in de Help (10 september)
- [x] Telefoon bruikbaar gemaakt: zoekknop, domein als lijst, staande ring, rustiger labels (10 september)
- [x] Fine-tuning-schuiven achter een dichte uitklap in het bedieningspaneel
- [x] Release 0.6 (17 september): hover-ring, klikbare domeincaptions met in- en uitvouwen, breder en resizable leespaneel dat vanaf de titel scrolt, sidebar-tabs met label, stille nodes met ademende domeinen, modeschakelaar in tekstkleur, Releases-tab in de Help
- [x] Release 0.7 (17 september): leespaneel in één vaste volgorde (wie, wat kun je doen, lezen), huis naast Views, labels één geheel met de node in domeinkleur, radar-ping in plaats van ademen, tab-woorden alleen op het overzicht, zoombalk tegen het vel op de telefoon, trail zonder scrollbalk
- [x] Release 0.8 (17 september): nugget openen brengt al zijn relaties in beeld (dichterbij bij weinig, verder weg bij veel), Hubs benoemt eerst de relaties van de focus, lijnen naar een dicht domein in domeinkleur en klikbaar, pop-overs op telefoon en desktop netjes, Help-kruisje bereikbaar op telefoon
- [x] Release 0.9 (17 september): focuslabel als dekkende pil met domeinstip, telefoonvellen op dvh zodat de zoombalk niet op het vel valt bij zichtbare browserbalken
- [x] Release 0.10 (17 september): schone landscape-laag op de telefoon, vingersleep verloor de node (NaN-bug), getekende pijlen, refit op wat je bekijkt bij wegklikken van panelen, aanwijslabel weg na tik
- [x] Release 0.11 (17 september): zijtabjes blijven in landscape aan hun paneel, ook bij slepen van de greep
- [x] Release 0.12 (17 september): Details-tabje sleepbaar als breedtegreep (tablet/landscape), focuslabel kort zichzelf in en gaat onder de node in een smalle middenstrook, geen hover-tip op aanraakschermen
- [x] Release 0.13 (17 september): draaien van de telefoon fit wat je bekijkt (focus met relaties, selectie of hele wolk)
- [x] Release 0.14 (17 september): labels kiezen eerst een plek zonder nugget en worden doorzichtig onder de muis; About als eigen Help-tab met demand.nl en GitHub/LinkedIn-icoontjes
- [x] Release 0.15 (17 september): focuslabel in dezelfde familie als de andere labels en vervaagt ook, probleem/oplossing-merkteken in elk label, één actiebalk naast de modusschakelaar (met vergrootglas ook op desktop), zoekicoon gecentreerd
- [x] Release 0.16 (17 september): relatiebadge op een dicht domein als klikbaar vak in domeinkleur met aanwijslabel; labels ontwijken rail en zoombalk op de telefoon
- [x] Release 0.17 (18 september): nuggetnamen zonder interne code (code blijft in de data, doorzoekbaar en in de hover van de titel); splitsregel in build.py
- [x] Release 0.18 (18 september): relaties van de open nugget krijgen ook in een volle ring hun naam, vlakbij met een doorgetrokken lijntje in domeinkleur
- [x] Release 0.19 (18 september): domeinnaam van een open domein buiten de ring op de rustigste kant (nooit over eigen nuggets), open en aangewezen nugget erbovenop, naam wijkt terug; domein "Data Semantics Description" heet in beeld "Data Semantics"
- [x] Release 0.20 (21 september): Help met tekeningen naast de uitleg (onderhoudsregel in de template-header); seed-data van Robert met `code` als apart veld
- [x] Release 0.21 (21 september): de modusschakelaar (Find, Browse, Follow) is weg; zoeken als gecentreerd palet met resultaten eronder (vergrootglas of /), domeinnaam in de zoekresultaten bovenaan en opent als Home; bij de open nugget drie keuzes (Its relations, Its place in the cloud, Rings by distance; de derde vervangt de Distance-layout en zet de layout terug bij sluiten, layoutknoppen op slot zolang hij aanstaat); huisje bij Overview en echte zeshoeken in het Views-menu; labels mijden de vaste balken (Cloud/Nearby, zoombalk, hintkaart; die stonden `position:fixed` en werden nooit als bezet geteld); buurt of één domein staat in een seconde stil. Aanleiding: de gescripte doorloop van stories 033–036 op de live site (frictielijst in stap 1)
- [x] Telefoonbediening herzien: hamburger rechtsboven, vel met greep en titel, Cloud/Nearby op de rand, kop krimpt, trail weg (11 september)
- [x] Drie aanraakbugs: pop-overs en het Views-menu sloten niet bij een tik ernaast, labels liepen van het scherm

## Volgende stappen, op volgorde

### 0. Leren door te doen: drie stille hints  `[x]`
Doel: een nieuwe gebruiker leert de drie kernhandelingen binnen een minuut, zonder tutorial, en een terugkerende gebruiker ziet er niets van. Gedaan op 10 september 2026.
- [x] Hint 1 bij de eerste lading naast de grootste domein-zeshoek: "Click a domain to open it."
- [x] Hint 2 zodra een domein open is, naast een vrijstaande nugget; op de telefoon naast de lijst in het onderste vel
- [x] Hint 3 zodra het detailpaneel open is, naast de Neighbourhood-knop
- [x] Eén zin per hint, een pijltje naar het element, en een stippellijn in amber om het ding zelf, zodat het nooit gokken is welk element bedoeld wordt
- [x] Weg bij de handeling, bij een tik erbuiten, of voorgoed met het kruisje. Onthouden in de browser; na drie bezoeken zonder afronden houdt het vanzelf op
- [x] Help heeft een knop "Take the 1-minute tour" die ze opnieuw afspeelt
- [x] e2e: eerste lading toont hint 1, na een domein hint 2, na een nugget hint 3, tweede lading niets, de tourknop speelt ze opnieuw af
- [~] Bedieningspaneel dicht bij de eerste lading: niet gedaan, want de zoekbalk staat in dat paneel en zoeken is juist de eerste stap. In plaats daarvan staan Node spacing, Node size en Ring spin nu onder een dichte "Fine-tuning", waardoor het paneel bij binnenkomst nog vier dingen toont in plaats van zeven.
Klaar als: een nieuwe gebruiker zonder uitleg binnen een minuut een nugget met zijn relaties open heeft.

### 1. Gebruikerstest op de vier stories  `[ ]`
Gescripte doorloop gedaan op 21 september (desktop en telefoon, Playwright tegen de live site): alle vier de stories lukken zonder uitleg en alles past in beeld. Frictie, op volgorde: (1) modi overlappen en wisselen nam werk weg → opgelost in 0.21; (2) een open domein leest niet, 7 namen op 69 → stap 19; (3) elke overgang 2 tot 2,8 s → sneller sinds 0.21 voor kleine beelden; (4) zoeken op een domeinnaam gaf geen domein → 0.21; (5) hints en de Cloud/Nearby-knop over labels → 0.21. Klein: dicht domein achter het rechterpaneel bij Home, selectie dimt de rest te ver, labels schemeren door het Views-menu op de telefoon. De twee sessies met echte mensen blijven staan.
Doel: ons oordeel vervangen door bewijs. Het rapport is duidelijk dat leesbaarheid boven 100 nodes nauwelijks onderzocht is.
- [ ] Twee sessies van 30 minuten: Robert en één domeinvertegenwoordiger
- [ ] Per sessie de vier stories doorlopen: 033 relaties tussen domeinen, 034 zoeken en buurt lezen, 035 domein-Home, 036 selectie
- [ ] Per story noteren: gelukt zonder uitleg ja/nee, waar geaarzeld, wat gezegd
- [ ] Top 5 frictiepunten als issues in dit plan zetten
Klaar als: beide sessies gedaan en de top 5 hieronder staat.

### 2. Degree-of-interest bij hubs  `[ ]`
Doel: bij een hub met 40 relaties niet alles tegelijk tonen, maar de relevantste eerst (patroon nummer één uit het rapport).
- [ ] Score per buur: relatiesoort (adresseert weegt zwaarder), zoekterm-match, aantal eigen relaties, ander domein weegt zwaarder dan eigen domein
- [ ] Buurtweergave toont top-12, knop "+12 more" per klik
- [ ] Twee tot vier buren gemarkeerd als "interessante richting" (ander domein, veel relaties)
- [ ] e2e: hub met 40 relaties toont er 12, klik toont 24
Klaar als: hub AI_P1i opent leesbaar zonder overlappende labels.

### 3. Domein-naar-domein overzicht  `[ ]`
Doel: in het startoverzicht direct zien welke domeinen het meest met elkaar te maken hebben.
- [ ] Lijndikte tussen ingeklapte domeinen op aantal gedeelde relaties, met teller bij hover
- [ ] Klik op zo'n lijn: selectie van precies de nuggets die de twee domeinen verbinden, selectiepaneel toont ze
- [ ] Optioneel: matrixweergave domein × domein als knop in het paneel
Klaar als: "welke twee domeinen moeten samen aan tafel" in één klik te beantwoorden is.

### 4. Opgeslagen views: delen en onthouden  `[ ]`
Doel: een gevonden beeld terugvinden en delen, zonder account. Twee helften, user stories 038 en dit plan.
- [ ] Toestand (open domeinen, layout, focus, selectie, filters, zoom) in de URL-hash
- [ ] Knop "Copy link" in de zoombalk
- [ ] Link naar één nugget: `/cloud.html?kb=<slug>&focus=<id>` opent meteen die nugget met zijn relaties in beeld, en een deelknop bij de titel in het leespaneel kopieert hem (wens Wouter, 21 september)
- [ ] Openen van zo'n link herstelt de toestand
- [ ] **Eigen indeling onthouden** per kennisbasis in de browser: vastgezette nuggets, verplaatste domeinen, open domeinen, layout, labels, thema. Bij terugkomst hersteld, met een regel "view restored" en één knop terug naar het standaardbeeld
- [ ] Een gedeelde link overschrijft de eigen indeling niet; nuggets die niet meer bestaan worden stil overgeslagen
Klaar als: een link uit Slack het exacte beeld opent, en wie terugkomt zijn eigen indeling terugziet.

### 5. Data uit de backend, per knowledge base  `[ ]`
Doel: dezelfde bron als Robert's editor, in deze stap alleen lezen, per gepubliceerde knowledge base. Nu toont de cloud altijd de ingebakken seed van 7 september.
De publieke endpoints bestaan al (`backend/app/routers/public.py`): lijst van gepubliceerde bases, domein-as per base, graph per gekozen domein(en), wikitekst per concept binnen die projectie.
- [ ] Adres `/cloud.html?kb=<slug>`; zonder slug een keuzescherm met de gepubliceerde bases; seed als fallback zonder backend
- [ ] Bij openen domeinen en graph ophalen en omzetten naar de compacte structuur; wikitekst pas bij het openen van een nugget
- [ ] Per base bepalen: welk veld clustert (domeinveld uit de backend, anders type) en welke twee typen binnen/buiten de ring horen; past dat niet, dan P ↔ S terugvallen op Clusters en één vorm
- [ ] Met Robert: de publieke graph geeft zonder gekozen domein bewust een lege graph; de cloud heeft "alle domeinen" nodig (uitbreiding endpoint of per domein ophalen en samenvoegen)
- [ ] Optioneel, in overleg: knop "Open in Knowledge Cloud" in de editor met de slug
- [ ] Geen schrijfacties in deze stap; live meebewegen via Yjs en bewerken (stap 15, stap 20) bewust later
- [ ] Seed-data (`knowledge-graph/demand-seed-data.json`) is sinds 21 september de eenmalige bron van de live kennisbank; wat teamleden daarna in de editor wijzigen staat alleen in TypeDB. Deze stap is dus de enige manier om die wijzigingen in de cloud te zien; wat er wanneer bij kwam is stap 13
Klaar als: een wijziging in de editor van base X na verversen zichtbaar is in `/cloud.html?kb=X`.

### 6. Adaptieve suggestie (Waarnemer)  `[ ]`
Doel: de HAN-Waarnemer, maar alleen als voorstel (mixed-initiative, zie rapport §5).
- [ ] Simpele detectie: veel zoeken zonder klikken → Find; veel Shift-klikken → selectie-tip; veel terug in het spoor → Follow
- [ ] Klein niet-modaal element onder de rollen: "Try Follow?" met één klik, negeren kost niets
- [ ] Teller: geaccepteerd / genegeerd; onder 70% acceptatie uitzetten
Klaar als: de suggestie er is, gemeten wordt, en nooit zelf schakelt.

### 7. Toegankelijkheid  `[ ]`
- [ ] Toetsenbordnavigatie door nuggets (Tab door zoekresultaten en relatielijst werkt al, canvas niet)
- [ ] Contrast in light mode van de acht domeinkleuren op wit gecontroleerd
- [x] Reduced motion: menu's, panelen, vellen en flits staan stil bij `prefers-reduced-motion`; de ringen draaien al niet meer (afgevinkt 21 september; het ontvouwen op het canvas heeft nog geen aparte stand)
- [ ] Alfabetische lijst per open domein als tweede ingang naast zoeken en de ring; dit is ook wat een schermlezer krijgt (stap 19)

### 8. Ask-modus: vraag stellen, de graph als onderbouwing  `[ ]`
Doel: een vierde werkwoord naast Find, Browse en Follow. Je stelt een vraag in gewone taal, het antwoord komt streamend in het detailpaneel, en de cloud toont precies de nuggets waar het antwoord op steunt. Aanleiding: de studio-app van AIM (zie hieronder) en het KG/LLM-rapport.

Wat we uit `AIM-kennisplatformen/studio` hernemen: het streaming-eventprotocol over een socket, het idee van perspectieven op één antwoord, Langfuse voor tracing, en de citation- en suggestion-componenten. Wat we niet hernemen: de vaste hub van root plus drie subnodes, en de aanname dat de getoonde graph het antwoord verklaart (daar draait de RAG over literatuur, niet over de graaf).

**Fase A — antwoord uit onze eigen graaf** `[ ]`
- [ ] Publiek streaming endpoint in onze backend, naast `public.py`, per knowledge base: vraag erin, tekst plus geciteerde nugget-id's eruit
- [ ] Retrieval graph-first: zoeken op titel, beschrijving en wikitekst, daarna de buurt van de treffers als context meesturen. Geen vector-database bij 475 nuggets; pas toevoegen als blijkt dat zoeken tekortschiet
- [ ] Antwoord citeert nugget-id's; de cloud opent een buurtweergave van precies die nuggets met de relaties ertussen; klik op een citaat zet die nugget in focus met wikitekst
- [ ] Geen dekking in de graaf: één wedervraag of "dit staat niet in deze kennisbasis", nooit een gok
- [ ] Vier voorgestelde vragen bij een open nugget: welke oplossingen adresseren dit, waar snijdt dit domeinen, wat is de sterkste onderbouwing, verwante open problemen
- [ ] Domein-zeshoek als perspectief: met een antwoord open een domein tikken stelt dezelfde vraag vanuit dat domein en licht die nuggets op
- [ ] Help bijgewerkt, user story met Gherkin, e2e: vraag stellen, citaat aanklikken, buurt klopt
Klaar als: een vraag een antwoord geeft waarvan elke bewering naar een aanklikbare nugget wijst.

**Fase B — literatuur als tweede laag** `[ ]`
- [ ] De MCP-server van studio (`paper_search` / `get_literature_supported_knowledge`, Qdrant + Zotero) vanuit hetzelfde endpoint aanroepen
- [ ] Literatuurbronnen apart tonen van nugget-bronnen, duidelijk gescheiden
- [ ] Vereist dat HAN die server beschikbaar stelt met sleutels; anders slaat fase B over

**Fase C — samenkomen met studio** `[ ]`
- [ ] Beslissing van Wouter en Robert: wordt de cloud de graph-component binnen studio's chat-shell en login, of blijft het een eigen view naast de editor
- [ ] Niet bouwen voordat fase A staat en de gebruikerstest uit stap 1 gedaan is
Niet doen: studio in een iframe naast de cloud zetten. Andere login, vaste hub, en de graph verklaart daar niets.

### 9. Pad tussen twee nuggets  `[ ]`
Doel: de vraag "hoe hangen deze twee met elkaar samen" beantwoorden. Dat is precies de federatieve vraag: een probleem in domein A en een oplossing in domein D.
- [ ] Twee nuggets selecteren, knop "Show path"; kortste pad (BFS) met alle tussenstappen en relatiesoorten
- [ ] Het pad blijft opgelicht terwijl de rest dimt; de stappen staan als leesbare zin in het paneel ("A addresses B, B is related to C")
- [ ] Geen pad: dat zeggen, plus het dichtstbijzijnde paar tonen
- [ ] Optioneel: tweede en derde pad achter een knop
- [ ] Richting: vanaf een probleem alleen de "lost op"-lijnen volgen geeft de oplossingen die er echt aan werken, en omgekeerd; vraagt eerst de richtingscontrole uit stap 18
Bronnen: Termboard "Find path" (staat zelf in de DEMAND-data), lineage stroomop- en stroomafwaarts zoals in datacatalogi (Atlan). Onderzoek 7 september: het pad is de "gekozen richting" uit search, show context, expand on demand.
Klaar als: twee willekeurige nuggets uit verschillende domeinen hun verbinding tonen in een klik.

### 10. Gaten en losse einden  `[ ]`
Doel: laten zien waar de kennisbasis nog werk vraagt. Dit maakt de cloud ook nuttig voor de redactie, niet alleen voor lezers.
- [ ] Filter "Problems without a solution": problemen zonder enkele adresseer-relatie
- [ ] Filter "Solutions that address nothing" en "Nuggets without any relation"
- [ ] Per domein een klein cijfer: hoeveel problemen nog open zijn
- [ ] Filters zijn gewone selecties, dus exporteerbaar en deelbaar via stap 4
Klaar als: een domeinvertegenwoordiger in een klik ziet welke problemen nog geen oplossing hebben.

### 11. Terug naar de wiki  `[ ]`
Doel: zolang de cloud alleen leest (tot stap 15) moet wie iets wil wijzigen in een klik in Robert's editor staan.
- [ ] Knop "Open in wiki" in het detailpaneel, met de juiste URL per concept en knowledge base
- [ ] Met Robert afstemmen welk adres stabiel is; opent in een nieuw tabblad
- [ ] Andersom optioneel: "Open in Knowledge Cloud" in de editor (staat al bij stap 5)
Vereist stap 5. Klaar als: van nugget naar wikitekst bewerken een klik is.

### 12. Shortlist en data eruit  `[ ]`
Doel: een verkenning meenemen naar een vergadering of een document, niet alleen als plaatje.
- [ ] Shortlist: nuggets verzamelen tijdens het verkennen (ster of "Add to list"), blijft bewaard in de browser
- [ ] Export van een selectie of shortlist als CSV en JSON: id, titel, type, domein, relaties
- [ ] Printbare samenvatting per domein: aantallen, best verbonden nuggets, kruisverbanden, op een pagina
Klaar als: een selectie in Excel of in een verslag te plakken is.

### 13. Wat is er bij gekomen, en wanneer  `[ ]`
Doel: zien wat er sinds de import met de hand is toegevoegd, en hoe de kennisbasis in de tijd is gegroeid. Nuttig voor de redactie (wie vult aan, waar gebeurt niets) en voor een terugkerende lezer (wat is nieuw sinds mijn vorige bezoek).

Wat er al is en wat niet:
- De backend zet op elk concept en elke relatie een `created_at` en een `updated_at` (`backend/app/typebridge/schema/graph/common/concept.yaml`), en de ids zijn UUIDv7, waar de aanmaaktijd in de eerste 48 bits zit. De volgorde van ontstaan is dus ook zonder extra veld af te leiden.
- **Herkomst ontbreekt**: nergens staat *hoe* iets erin is gekomen, met de hand, via een import of straks via een suggestie. Dat vraagt een extra veld, bijvoorbeeld `origin` met de waarden `import`, `manual` en `suggested`. Dat is een wijziging in Roberts schema, dus eerst overleggen.
- De ingebakken seed van 7 september heeft geen van beide: alleen id, type, titel, beschrijving, domein, positie en wikitekst. Deze stap kan dus pas echt na stap 5.

Stappen:
- [ ] Met Robert: een veld voor herkomst op concepten en relaties, en dat meesturen in de publieke endpoints samen met `created_at`
- [ ] Zolang dat veld er niet is: de import herkennen aan de grote bult gelijke tijdstempels, en alles daarna tonen als "later toegevoegd". Duidelijk benoemen dat het een schatting is
- [ ] Filter "Added by hand" en filter "Added since …" met een datumkeuze; werkt samen met de bestaande filters en telt mee in de regel onder het logo
- [ ] Nieuwe nuggets krijgen een subtiele markering, bijvoorbeeld een dunne buitenring, geen nieuwe kleur; oudere vervagen niet
- [ ] Tijdbalk onder de wolk: sleep een handvat en zie de wolk groeien vanaf de import tot vandaag. Afspelen mag, maar standaard uit
- [ ] "Sinds mijn vorige bezoek": het moment van het vorige bezoek staat al in de browser (zie stap 4), dus dit kan zonder account
- [ ] Detailpaneel toont per nugget wanneer het is toegevoegd en wanneer het voor het laatst is gewijzigd
- [ ] Help bijgewerkt, user story met Gherkin, e2e: filter toont alleen wat na de import kwam; de tijdbalk op de eerste dag toont alleen de import
Klaar als: een redacteur in één klik ziet wat er na de import met de hand bij is gekomen, en wanneer.

### 14. Reageren op een nugget, met een seintje naar de eigenaar  `[ ]`
Doel: een lezer kan bij een nugget een reactie of vraag achterlaten, en degene die de nugget beheert krijgt daar een melding van. De cloud leest verder nog alleen (bewerken komt later, stap 15): reageren is dan de enige schrijfhandeling, en het raakt de kennisinhoud zelf niet.

Wat het vraagt:
- [ ] **Wie is de eigenaar?** Nergens staat nu wie een nugget beheert. Nodig: een eigenaar of team per nugget, of anders per domein als terugval. Afstemmen met Robert; hangt samen met het herkomstveld uit stap 13
- [ ] **Wie reageert?** De cloud kent geen login. Opties: naam en e-mail bij de reactie (laagdrempelig, maar open voor misbruik), of inloggen via de bestaande auth van de editor. Beslissing nodig voordat er gebouwd wordt
- [ ] Reactievak onder de wikitekst in het detailpaneel: één tekstveld, verzenden, klaar. Reacties staan in een aparte lijst onder de relaties, nieuwste boven, met naam en datum
- [ ] Melding aan de eigenaar per e-mail, via de mailtransport die er al is (story 031); per dag gebundeld, niet per reactie
- [ ] Nuggets met een onbeantwoorde reactie krijgen een klein teken in de cloud en een filter "Has comments"
- [ ] Opslag in de backend, niet in de browser: een reactie is van iedereen
- [ ] Help en Releases bijgewerkt, user story met Gherkin, e2e: reactie plaatsen, reactie zichtbaar, teken op de nugget
Klaar als: een lezer een vraag stelt bij een nugget en de beheerder die de volgende ochtend in de mail heeft.

### 15. Bewerken vanuit de cloud  `[ ]` richting besloten op 21 september, bouw later
Wouter vroeg op 17 september of de bewerkfunctie van de editor in deze interface kan worden overgenomen. Op 21 september is de richting besloten: **bewerken komt uiteindelijk in de cloud, als tweede client van de kamer van de editor (Hocuspocus en Yjs), nooit als tweede schrijfpad.** De editor blijft de waarheid voor wikitekst en relaties; de cloud wordt er een tweede gezicht op. Het onderzoek van 7 september stelde "alleen lezen in de eerste versie" al als fase, niet als principe.
- Volgorde: eerst stap 5 (echte data uit de backend), dan de probeermodus (stap 20) om de gebaren te leren op een kopie, dan pas schrijven naar de kamer, na een gesprek met Robert over wie wat bezit
- Wat de cloud beter kan dan een formulier: een relatie leggen door twee nuggets te verbinden, een nugget naar een ander domein slepen. Zware handelingen, zoals wikitekst schrijven, blijven voorlopig in de editor via "Open in wiki" (stap 11)
- Keuzes die nu al vaststaan zodat dit niet dichtzit: ids en het `code`-veld blijven stabiel, data loopt via de backend en niet via een eigen kopie, en de leesgebaren van vandaag worden straks de bewerkgebaren (zie stap 20)
- Uit het onderzoek van 7 september: rollen zijn views, geen modes. Bewerken is de enige stand waarin een gebaar iets anders betekent en verdient daarom de zwaarste markering: twee zichtbare signalen en altijd een uitknop
Vereist stap 5 en stap 20. Klaar als: een teamlid in de cloud een relatie legt en die in de editor van Robert ziet staan.

### 16. Mobiel, tweede ronde: lezen staat voorop  `[ ]`
De telefoonversie is bruikbaar sinds 11 september, maar nog niet af. De richting die Wouter aangeeft: de tekening stapt terug en lang lezen van de wikitekst wordt de hoofdzaak.
- [ ] Alles wat niet leest staat standaard ingeklapt: labels, domeinen, filters. Domeinen ingeklapt als één rij gekleurde stippen (of streepjes), tik om uit te klappen
- [ ] Het leespaneel opent hoger en de wikitekst krijgt leesbreedte en regelafstand voor lange stukken; relaties onder de tekst, ingeklapt met een teller
- [ ] De tekening is op een telefoon vooral kaart en bevestiging: klein bovenin, tik om hem groot te maken
- [ ] Testen met echte wikiteksten van meer dan een scherm lang
- [ ] De telefoonlijst per domein (nu per soort, op aantal relaties) krijgt een schakelaar "op naam" (stap 19)
Vragen die eerst beantwoord moeten worden staan in het gesprek van 17 september.

### 17. Verhalende rondleiding: een vraag als pad door de wolk  `[ ]`
Kies een vraag ("hoe krijg ik datakwaliteit op orde?") en de cloud loopt stap voor stap een pad af: per stap opent één nugget, met één zin die zegt waarom deze hier hoort, en de lezer kan op elk punt stoppen, afslaan of verder. Geen game engine, wel het gevoel van een tocht.
- Bouwstenen die er al zijn: de Follow-modus (één draad naar buiten), het spoor (terug en vooruit), het pad tussen twee nuggets (stap 9) en de Ask-modus (stap 8) die het pad en de zinnen kan kiezen.
- Eerst zonder LLM: een handvol vaste rondleidingen per domein, met de hand geschreven (nuggets en zinnen in een klein JSON), zodat we het gevoel kunnen testen voordat stap 8 er is.
- Past bij persona "gids"; de opdrachtgever wil dat de betekenis van nuggets te ervaren is en niet alleen te lezen.
- Bewust geparkeerd als alternatief: 3D of een spelvorm; zie Parkeerplaats.

### 18. Richting en naam van relaties, altijd zichtbaar bij de open nugget  `[ ]`
Doel: de lijnen van de open nugget vertellen wat de relatie is en welke kant op, zonder hover. Nu staat de soort alleen in de hover van een lijn in de buurtweergave, met pijlpunt bij het doel. De data kent drie soorten: 497 keer "addresses", 69 keer "is addressed by", 307 keer "is related to". Onderzoek 7 september: gelabelde lijnen voor getypeerde relaties zijn een bewezen patroon (Capacities), en relaties verifiëren moet in een stand zonder bundeling.
- [ ] **Controle vooraf, ook voorwaarde voor stap 9:** `build.py` neemt `label_backward` als lijnnaam en de tekening zet de pijlpunt bij het doel, terwijl de vrije zin in `label_forward` de omgekeerde richting beschrijft ("data dictionary addresses key terms…" bij een lijn van probleem naar oplossing). Eén richting kiezen, vastleggen in de build en testen
- [ ] Bij de open nugget staat de soort altijd op de lijn, in de leaderstijl van de labels: "lost op" met pijlpunt, "verwant" zonder pijl; in het overzicht blijft alles stil
- [ ] De 497 vrije zinnen uit `label_forward` importeren (nu weggegooid door `build.py`) en tonen als regel in het paneel en als tip bij de lijn
- [ ] E2e: elke lijn van de open nugget heeft een soort; "verwant" heeft geen pijl; het overzicht is onveranderd
Bron: Termboard zet de naam op elke lijn (staat zelf in de DEMAND-data). Klaar als: iemand bij een open nugget zonder klikken ziet welke relaties gericht zijn, welke kant op, en welke los.

### 19. Relaties in vaste kopjes en een alfabetische ingang  `[ ]`
Doel: de relaties in het paneel lezen elke keer hetzelfde, en er is een tweede ingang naast zoeken en de ring. De volgorde van het paneel zelf (verbonden domeinen, beschrijving, wikitekst, relaties) blijft; stap 16 wil op de telefoon juist de wikitekst voorop.
- [ ] Binnen het relatieblok vaste kopjes: "Lost op", "Wordt opgelost door", "Verwant"; lege kopjes blijven weg; de vrije zin uit stap 18 als context bij de relatie (Capacities toont bij een backlink het blok eromheen, niet alleen de titel)
- [ ] A-Z-lijst per open domein, met probleem- en oplossingsglyph; tikken opent de nugget; op de telefoon als schakelaar op de bestaande lijst (stap 16), op desktop in het paneel
- [ ] Hoort bij stap 7: de lijst is wat een schermlezer krijgt
Bron: de begrippenpagina van Skosmos (Nationale Bibliotheek van Finland, open source, staat in de DEMAND-data) heeft altijd dezelfde blokken: bredere, smallere, verwante termen, definitie. Klaar als: een nieuwe lezer een nugget vindt zonder de tekening te gebruiken.

### 20. Probeermodus: bewerken op een kopie in de browser  `[ ]`
Doel: de bewerkgebaren leren en testen zonder dat iets de gedeelde data raakt. Eerste stap van stap 15. Ingepland na stap 5, omdat een voorstel anders slaat op een seed van 7 september die niemand meer bewerkt; de bouw kan eerder beginnen op de seed als we de gebaren willen voelen.
- [ ] Aanzetten via het Views-menu als eigen gereedschap. Twee zichtbare signalen zolang de modus aanstaat (NN/g over modes, onderzoek 7 september): een band bovenin "Probeermodus, niets wordt bewaard" met de knop "Terug naar de echte data", én een andere canvasachtergrond; herladen gooit ook alles weg, geen localStorage
- [ ] Gebaren die niet botsen met wat er al is (dubbelklik wist nu de focus, slepen zet vast, tik opent, knijpen zoomt): een knop "Nieuwe nugget" in de band die op de volgende tik plaatst (naam, probleem of oplossing, domein van de plek); zichtbare handvatten aan de open nugget om een relatie te trekken met de keuze "lost op" of "verwant"; een menu via lang indrukken of rechtermuisknop met "Pad naar…" (stap 9), "Deel link" (stap 4) en "Bewerken"; alles ook via knoppen en toetsenbord
- [ ] Eigen werk herkenbaar aan een tweede kleur of dubbele rand, niet aan stippels: de stippelring is al van de vastgezette nugget (consistentieregel in de ontwerpprincipes)
- [ ] Technisch contract: tijdelijke ids `local:<sessie>:<nummer>`, de kopie bevroren op de kennisbank en revisie waarop ze is gemaakt, een vast verschilformaat, en de simulatie en tellers die nu van onveranderlijke data uitgaan omgebouwd naar toevoegen en verwijderen; echte nuggets zijn niet te verwijderen, wel te herverbinden
- [ ] "Voorstel downloaden" (niets wordt verstuurd): alleen de wijzigingen, als JSON met kennisbank en revisie, en als leesbare zinnen ("Nieuw: X (oplossing, Data Quality). Relatie: X lost Y op."), om aan Robert of in de editor te geven; niets gaat ooit naar de backend
- [ ] E2e: nugget en relatie toevoegen, eigen werk zichtbaar anders, weggooien maakt de kopie gelijk aan de bron, het voorstel bevat precies de wijzigingen
Bron voor de gebaren: Termboard (dubbelklik, handvat slepen, contextmenu), aangepast aan wat de cloud al doet. Tweede blik van Codex op 21 september: contract, volgorde na stap 5 en de gebaren komen daaruit. Klaar als: iemand een nugget en een relatie toevoegt, ziet dat het van hem is, alles kan weggooien en een voorstel kan meenemen.

### Horizon
- Bewerken in de cloud, als tweede client van de kamer van de editor (stap 15). Nooit een tweede schrijfpad.
- Bronnen in de DEMAND-data die zelf een graaf- of begrippenbrowser zijn en waar we uit putten: Termboard (naam op de lijn, pad, export, gebaren), Skosmos (vaste blokken per begrip, A-Z), Neo4j (zoeken in zinnen en perspectieven, via Bloom als voorbeeld; de data noemt alleen neo4j.com), Atlan (lineage als richting in het pad), PoolParty (alleen productpagina, geen concrete weergave). Bekeken op 21 september; Skosmos en PoolParty uit eigen kennis. Het onderzoek van 7 september staat in `docs/research/graph-verkenningsview-onderzoek.md`.

## Kleine dingen (los oppakken)

- [x] Voor Robert: `code` als veld in het seed-contract en attribuut in TypeDB, dezelfde splitsregel als in `knowledge-cloud/build.py` in `data-stijn/convert_yaml_to_seed.py`, eenmalige migratie van de live kennisbank (code uit label naar attribuut); tot die tijd toont de editor de codes nog en de cloud niet (18 september, wens opdrachtgever) **Gedaan door Robert op 21 september** (seed, converter, `build.py`, `code`-attribuut in het model); de bijwerking van de live database loopt via PR #125 (schema-sync bij opstarten)
- [ ] Knop in het spoor: "Show visited" licht alle nuggets op die je deze sessie hebt bekeken (het spoor houdt er 100 bij), als selectie, zodat je aan het eind ziet waar je bent geweest en dat kunt exporteren (stap 12). Vastgezette nuggets zijn al zichtbaar aan hun stippelring en de knop "Release pins"; een teller erbij is genoeg. Idee van Wouter, 17 september
- [ ] Minimap rechtsonder, zoals in Miro; nu alleen Fit en Recenter voor orientatie
- [ ] Opdrachtbalk met Cmd+K: naar een nugget, domein, modus of layout springen zonder muis (hoort ook bij stap 7)
- [ ] Zoeken binnen een selectie, en filteren op relatiesoort (er zijn maar drie soorten, dus een schakelaar "alleen gericht" volstaat)
- [ ] Regel in de About: de cloud vraagt geen account en verstuurt niets, alles draait in de browser (zoals Termboard het ook zegt)
- [ ] Voor Robert, ter overweging: Termboard draait veertien modelchecks (dubbele namen, ontbrekende beschrijvingen, kringen); de editor heeft een "unfinished"-lijst, dubbele namen en lege relaties nog niet. "Compare models" van Termboard is een voorbeeld voor stap 13
- [ ] Insluitbare weergave voor de DEMAND-site: `/cloud.html?embed=1` zonder panelen
- [ ] Privacyvriendelijke telling van gebruik (welke modus, hoeveel zoekopdrachten, geen persoonsgegevens), als onderbouwing voor stap 1 en stap 6
- [ ] Meten hoe de cloud zich houdt bij een kennisbasis van 2.000 nuggets, voordat stap 5 live gaat

## Parkeerplaats (niet nu)

- Chat naar TypeQL als losse functie. Vervangen door stap 8; het overtrust-risico uit het rapport blijft gelden, dus altijd zichtbare bronnen.
- Edge bundling als esthetiek in het overzicht. Pas als er om gevraagd wordt.
- 3D of WebGL-wolk als landingsbeeld. Kost meer dan het oplevert; het ingeklapte overzicht doet dit werk al.

## Persona's

Stories 001 tot 032 zijn geschreven vanuit de makers van een kennisbasis. De lezer ontbrak, ook in het PRD (`docs/prd/`, dezelfde repo): daar stond geen zoekeis, alleen filteren van de takenlijst. Sinds 11 september 2026 staat de lezerspersona in `docs/prd/goal-objective-and-context.md` met eisen in hoofdstuk 12 van de functionele eisen, en zijn er twee stories bij:

- **037** de data professional die kennis komt zoeken: zoeken door wikitekst, combineerbare filters, lezen met context, geen doodlopende wegen.
- **038** de eigen indeling die bewaard blijft tot het volgende bezoek.

Wat daarvan nog open is in de cloud: een filter op relatiesoort, een filter "kruist naar een ander domein", één knop die alle filters wist, suggesties bij nul resultaten, en het onthouden van de indeling (stap 4).

## Frictiepunten uit de gebruikerstest

Eerste feedback, 10 september 2026, positief. Twee punten:

- [x] **Explosief openen van een domein.** Opgelost: de nuggets ontvouwen zich nu vanuit de zeshoek in ± 450 ms met een uitlopende curve, daarna beweegt de simulatie alleen nog zacht na. Binnen het venster van 200–500 ms dat als optimaal geldt voor ruimtelijke transities.
- [x] **Leercurve: één uur om het systeem te leren.** Opgelost met stap 0: drie stille hints in plaats van een onboarding-blok, plus een tour-knop in de Help en een rustiger bedieningspaneel.
- [x] **De telefoonversie was niet bruikbaar** (10 september). Vijf dingen waren mis en zijn verholpen: zoeken zat verstopt in een gesloten vel (nu een vergrootglas in de bovenbalk dat het vel opent met de cursor in het zoekveld); een geopend domein viel half buiten beeld (past nu in de vrije strook); 139 nuggets van 5 px zijn niet aan te tikken (een geopend domein komt er nu ook als lijst bij, gesorteerd op aantal relaties); domeinnamen liepen van het scherm (de ring is op telefoons een staande ellips binnen de vrije strook); en labels stapelden op elkaar (minder hublabels, kleinere teksten, ringlabels pas bij inzoomen).

## Besluit over modi (21 september 2026)

Er is geen modusschakelaar meer. Elke knop beantwoordt één vraag: **Views** zegt wat open staat (Community, Domain), de schakelaar onder een open nugget zegt hoe je die ene nugget ziet (Its relations, Its place in the cloud, Rings by distance), en de actiebalk zegt wat je wilt doen (home, Views, zoeken, help). Wat er later bijkomt, komt als knop in die actiebalk en niet als stand: **Ask** (stap 8, een vraag typen in hetzelfde zoekpalet, antwoord met de nuggets als bewijs), **Learn** (stap 17, de rondleiding, met een eigen band bovenin zolang hij loopt) en **Edit** (stap 20 als probeermodus, later stap 15). Reden: Find, Browse en Follow bleken hetzelfde te doen als Views plus de nugget-schakelaar, en het onderzoek van 7 september zegt het al: rollen zijn views, geen modes.

## Ontwerpprincipes die we volgen

Bronnen: Laws of UX (lawsofux.com), de Gestalt-principes (Label Vier), de tien heuristieken van Nielsen Norman Group, en het rapport over UI/UX-paradigma's voor de interactie tussen kennisgrafen en taalmodellen (10 september 2026). Per principe wat het hier betekent; nieuwe functies toetsen we hieraan.

| Principe | Wat het voor de cloud betekent | Stand |
|---|---|---|
| Progressieve onthulling (NN/g, rapport) | Nooit de hele wolk als werkinstrument; beginnen bij het ingeklapte overzicht, één domein, één nugget | Gedaan |
| Herkenning boven herinnering (NN/g 6, Jakob) | Iconen en labels op knoppen, tooltips overal, chips in plaats van codes, Miro-bediening die mensen al kennen | Gedaan |
| Zichtbaarheid van systeemstatus (NN/g 1) | Regel onder het logo zegt wat je ziet; vergrendelde knoppen zeggen waarom; statusregel bij export | Gedaan |
| Gebruikerscontrole en vrijheid (NN/g 3) | Esc, spoor met terug/vooruit, Recenter, Show all, loslaten van pins, geen automatische moduswissel | Gedaan |
| Consistentie (NN/g 4) | Eén betekenis per kleur: domein = kleur, amber = focus, dichte ring = selectie, stippelring = vastgezet | Gedaan |
| Hick's law | Drie modi in plaats van vier; vier layouts; Views-menu in twee groepen | Gedaan |
| Fitts's law | Grote tik-doelen op telefoons, ronde knoppen op de velrand, zoombalk onderaan | Gedaan |
| Miller's law / cognitieve belasting | Hubs-labels: ongeveer één op de tien, minimaal 6, maximaal 24; buurtweergave 1 of 2 hops | Gedaan |
| Gestalt: nabijheid, gelijkenis, omsluiting | Clusters per domein, hulpringen Problems/Solutions, chips en panelen als omsloten groepen | Gedaan |
| Gestalt: continuïteit, verbondenheid | Pijlen op relaties, aanwijslijntjes bij verplaatste labels, spoor als doorlopende regel | Gedaan |
| Doherty-drempel (< 400 ms) | Rendering onder 2 ms per frame; ontvouwen in 450 ms; sluiten van vellen in 320 ms | Gedaan |
| Change blindness vermijden (rapport) | Geen nodes die zonder overgang verschijnen; ontvouwen vanuit de zeshoek; zachte nabeweging | Gedaan |
| Historische breadcrumbs (rapport) | Het spoor toont de chronologische stappen, niet een hiërarchie; klik herstelt de eerdere staat | Gedaan |
| Semantisch zoomen (rapport) | Meer labels bij inzoomen; ingeklapt domein → cluster → nugget → wikitekst | Gedeeltelijk: nog geen tussenniveau met samenvatting per cluster |
| Starburst beheersen (rapport) | Hubs met 40 relaties tonen nu alles; top-N met "meer" ontbreekt | Open, stap 2 |
| Kleur nooit als enige drager (WCAG, rapport) | Vorm + vulling voor probleem/oplossing, ring + gloed voor focus; domeinen alleen kleur | Deels open: domeinen krijgen nog geen icoon of arcering |
| Toetsenbordnavigatie en ARIA (rapport) | Panelen en menu's zijn bereikbaar; het canvas zelf niet | Open, stap 7 |
| Objectieve toon (rapport) | Geen "ik zie dat je…"; teksten beschrijven de data | Gedaan; geldt ook voor toekomstige chat |
| Hulp op het moment zelf (Peak-end, Zeigarnik) | Stille hints in plaats van een tutorial vooraf, één keer, met een tour-knop in de Help | Gedaan |
| Fitts op een telefoon | Grotere nuggets, ronde knoppen op de velrand, en een lijst naast de tekening zodat een duim een naam raakt in plaats van een hexagon van 5 px | Gedaan |
| Semantisch zoomen op een telefoon | Ringlabels en hublabels verschijnen pas bij inzoomen | Gedaan |
| Rollen zijn views, geen modes (NN/g modes, onderzoek 7 september) | Modi en Views veranderen wat je ziet, niet wat een gebaar doet. De probeermodus wordt de enige echte modus en krijgt daarom twee zichtbare signalen en altijd een uitknop | Open, stap 20 |
| Overtrust bij taalmodellen tegengaan (rapport) | Elke bewering wijst naar een aanklikbare nugget; geen dekking betekent een wedervraag | Open, stap 8 |

Wat het rapport verder beschrijft over ghost nodes en spraak hoort bij de editor of bij een latere fase; de cloud blijft alleen-lezen. Chat naast de graph is geen parkeerplaats meer maar stap 8.
