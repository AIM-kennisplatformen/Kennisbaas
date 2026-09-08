# Knowledge Cloud — afvinkplan

Verkenningsview voor de DEMAND-kennisgraaf, naast de graph+wiki-editor van Robert.
Doel: domeinen laten zien hoe ze samenhangen, zodat ze federatief kunnen samenwerken.
Bron: `knowledge-cloud/cloud.template.html` · bouwen: `python3 knowledge-cloud/build.py` (schrijft `my-react-flow-app/public/cloud.html`, live op `/cloud.html`) · testen: `node knowledge-cloud/e2e.mjs`
Live: https://claude.ai/code/artifact/148770d6-f86b-4419-bfac-59ebf51480c0 · Branch: `feature/knowledge-cloud-prototype`
Onderbouwing: `docs/research/graph-verkenningsview-onderzoek.md`

## Spelregels (per wijziging, laagdrempelig)

- [ ] Wijziging → `build.py` → `e2e.mjs` groen → Help bijgewerkt → commit → publiceren.
- [ ] Nieuwe functie krijgt een user story met Gherkin-criteria in `user-stories/` en een regel in de README-index.
- [ ] Iets dat in een modus niets doet is niet klikbaar en zegt waarom.
- [ ] Een node behoudt altijd domeinkleur en vorm; amber is alleen "focus", een dichte ring is "geselecteerd", een stippelring is "vastgezet".
- [ ] Nooit de hele wolk als werkinstrument: alles begint bij zoeken, een domein of een selectie.

## Gedaan (7 september 2026)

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
- [x] e2e-test met 57 checks
- [x] User stories 033–036

## Volgende stappen, op volgorde

### 1. Gebruikerstest op de vier stories  `[ ]`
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

### 4. Opgeslagen views  `[ ]`
Doel: een gevonden beeld terugvinden en delen, zonder account.
- [ ] Toestand (open domeinen, layout, focus, selectie, filters, zoom) in de URL-hash
- [ ] Knop "Copy link" in de zoombalk
- [ ] Openen van zo'n link herstelt de toestand
Klaar als: een link uit Slack het exacte beeld opent.

### 5. Data uit de backend, per knowledge base  `[ ]`
Doel: dezelfde bron als Robert's editor, alleen lezen, per gepubliceerde knowledge base. Nu toont de cloud altijd de ingebakken seed van 7 september.
De publieke endpoints bestaan al (`backend/app/routers/public.py`): lijst van gepubliceerde bases, domein-as per base, graph per gekozen domein(en), wikitekst per concept binnen die projectie.
- [ ] Adres `/cloud.html?kb=<slug>`; zonder slug een keuzescherm met de gepubliceerde bases; seed als fallback zonder backend
- [ ] Bij openen domeinen en graph ophalen en omzetten naar de compacte structuur; wikitekst pas bij het openen van een nugget
- [ ] Per base bepalen: welk veld clustert (domeinveld uit de backend, anders type) en welke twee typen binnen/buiten de ring horen; past dat niet, dan P ↔ S terugvallen op Clusters en één vorm
- [ ] Met Robert: de publieke graph geeft zonder gekozen domein bewust een lege graph; de cloud heeft "alle domeinen" nodig (uitbreiding endpoint of per domein ophalen en samenvoegen)
- [ ] Optioneel, in overleg: knop "Open in Knowledge Cloud" in de editor met de slug
- [ ] Geen schrijfacties; live meebewegen via Yjs bewust later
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
- [ ] Reduced motion: geen ringrotatie, geen schuifanimaties (grotendeels gedaan)

## Parkeerplaats (niet nu)

- Chat naar TypeQL. Rapport: overtrust-risico, tabel boven graph. Pas na 5 en met zichtbare query.
- Edge bundling als esthetiek in het overzicht. Pas als er om gevraagd wordt.
- 3D of WebGL-wolk als landingsbeeld. Kost meer dan het oplevert; het ingeklapte overzicht doet dit werk al.

## Frictiepunten uit de gebruikerstest

_Leeg tot stap 1 gedaan is._
