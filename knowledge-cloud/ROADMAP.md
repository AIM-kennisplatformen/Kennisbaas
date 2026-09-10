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

## Gedaan (7–10 september 2026)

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

Eerste feedback, 10 september 2026, positief. Twee punten:

- [x] **Explosief openen van een domein.** Opgelost: de nuggets ontvouwen zich nu vanuit de zeshoek in ± 450 ms met een uitlopende curve, daarna beweegt de simulatie alleen nog zacht na. Binnen het venster van 200–500 ms dat als optimaal geldt voor ruimtelijke transities.
- [ ] **Leercurve: één uur om het systeem te leren.** Zie stap 0 hieronder. Uitgangspunt: niet één onboarding-blok, maar hulp op het moment dat je hem nodig hebt, één keer, en daarna stil.

### 0. Leren door te doen: drie stille hints  `[ ]`
Doel: een nieuwe gebruiker leert de drie kernhandelingen binnen een minuut, zonder tutorial, en een terugkerende gebruiker ziet er niets van.
- [ ] Hint 1 verschijnt bij de eerste lading als kleine ballon bij een domein-zeshoek: "Tap a domain to open it." Verdwijnt zodra iemand er één opent.
- [ ] Hint 2 verschijnt zodra een domein open is, bij een nugget: "Tap a nugget to read it and see its relations."
- [ ] Hint 3 verschijnt zodra het detailpaneel open is, bij het Neighbourhood-knopje: "Neighbourhood shows only this nugget and its relations."
- [ ] Elke hint is één zin, B1-niveau, met een pijltje naar het element, en gaat weg bij de handeling of bij een tik erbuiten. Nooit modaal, nooit meer dan één tegelijk.
- [ ] Onthouden in de browser dat de hints gezien zijn. In het Help-menu een regel "Show the hints again" en een "Take the 1-minute tour" die dezelfde drie hints achter elkaar afspeelt.
- [ ] Start extra rustig: bij de eerste lading is het bedieningspaneel dicht (ook op desktop) tot de eerste nugget open is, zodat er in het begin maar drie dingen te zien zijn: het overzicht, de modi, de zoekbalk.
- [ ] e2e: eerste lading toont hint 1; na een domein tap hint 2; tweede lading toont niets.
Klaar als: een nieuwe gebruiker zonder uitleg binnen een minuut een nugget met zijn relaties open heeft.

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
| Hulp op het moment zelf (Peak-end, Zeigarnik) | Stille hints in plaats van een tutorial vooraf | Open, stap 0 |

Wat het rapport verder beschrijft, chat naast de graph, ghost nodes, spraak, hoort bij de editor of bij een latere fase; de cloud blijft alleen-lezen. Twee dingen nemen we er wel uit mee zodra chat aan de orde is: vier voorgestelde vragen bij een klik op een nugget, en een wedervraag in plaats van een gok als de graph geen antwoord heeft.
