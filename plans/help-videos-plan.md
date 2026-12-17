# Kennisbaas · Korte videotutorials

Voorstel van 17 december 2026 op basis van `development` bij `d17d1f1`. De proef start na akkoord op dit plan.

**Begin met één premium tutorial van 24 seconden over selecteren.** We filmen de echte editor één keer. Dezelfde montage krijgt een Nederlandse en een Engelse versie, elk met een beoordeelde stem, ondertitels en een leesbaar stappenplan. De grens is **60 seconden per versie**, inclusief begin en einde. Eén video behandelt één handeling. De kijker moet die direct daarna zelf kunnen uitvoeren.

De eerste proef moet twee dingen aantonen. Een nieuwe gebruiker kan de handeling nadoen en na een UI-wijziging kan de maker de video met één commando opnieuw opleveren zonder handmatige montage. Pas daarna volgen de andere onderwerpen en de koppeling aan Help.

## 1. Zo ziet de eerste tutorial eruit

### Selecteren met een kader

Een rustige compositie met twee goed leesbare muziekkaarten en een derde net buiten het beoogde kader. De kijker ziet waar de muis begint, wanneer de kaarten geselecteerd raken en wat er na het loslaten overblijft. Het beslissende moment is dat de rand van het kader de tweede kaart **net raakt**. Zo wordt zichtbaar hoeveel van een kaart je moet meenemen.

| Richttijd | Beeld en beweging | Nederlandse stem | English voice |
|---|---|---|---|
| 0–4 s | De kaarten staan al in beeld. De cursor komt tot stilstand op een vrije plek linksboven. | Twee kaarten selecteren? Begin op een lege plek. | Selecting two cards? Start on an empty spot. |
| 4–10 s | Een subtiele ring markeert het indrukken. Sleep schuin langs de eerste kaart. Houd het beeld stil terwijl het kader groeit. | Houd de muisknop ingedrukt en sleep een kader over de kaarten. | Hold down the mouse button and drag a box across the cards. |
| 10–16 s | Het kader raakt de tweede kaart. Pauzeer met ingedrukte muisknop. Een rustige uitsnede brengt het raakpunt dichterbij. | Kijk naar de tweede kaart. Het kader hoeft alleen de rand te raken. | Watch the second card. The box only needs to touch its edge. |
| 16–21 s | Laat los. Het kader verdwijnt. Beide kaarten blijven geselecteerd. De derde blijft ongewijzigd. | Laat los. De twee kaarten blijven geselecteerd. | Release the mouse button. Both cards stay selected. |
| 21–24 s | Houd het resultaat in beeld. Laat de aanwijzer tot rust komen. | Stilte | Silence |

De tijden zijn montagedoelen. Na de stemproef krijgt elke zin genoeg ruimte in beide talen. De derde kaart maakt het verschil zichtbaar. Controleer of de echte selectie tijdens het slepen ook bij deze plaatsing goed leesbaar is. De proef faalt als de montage een selectie moet suggereren die de editor zelf niet toont.

### Visuele regie voor de hele reeks

- **Kadrering.** Begin direct bij de taak. Laat bij een menu eerst kort de locatie in de editor zien. Beweeg daarna in ongeveer 0,8 seconde met geleidelijke versnelling en vertraging naar de handeling. Houd de camera stil tijdens slepen, typen en lezen. Gebruik hooguit twee camerabewegingen per clip.
- **Aanwijzer.** Laat de cursor in een vloeiende baan naar zijn doel gaan, kort stilstaan en dan pas klikken. Een smalle contrastrand houdt hem zichtbaar op lichte én donkere vlakken. Eén ring van circa 250 ms bij indrukken. Bij slepen blijft een kleine stip zichtbaar tot het loslaten.
- **Accenten.** Per moment één aanwijzing, bijvoorbeeld de klikring of een kort opkomend toetslabel voor Shift. Gebruik Overpass, donkere inkt en een warme papiertint uit [DESIGN.md](../DESIGN.md). De echte kaartkleuren, selectiestijl, panelen en wiki-typografie blijven intact. Houd de onderste strook vrij voor twee regels ondertitels.
- **Geluid.** Een rustige, directe stem met korte adempauzes. Laat de relevante knop in beeld komen vóór de stem hem noemt. Geen achtergrondmuziek, lange logo-intro of decoratieve overgangen. Controleer de montage op werkelijke grootte in het helpvenster én op volledig scherm.

## 2. Welke video's eerst

De prioriteit volgt uit de twee gevraagde voorbeelden, de volgorde waarin handelingen op elkaar voortbouwen en wat beweging beter uitlegt dan een tekening. Er zijn geen gebruikscijfers verondersteld. De rij-ID’s komen uit [manual.js](../my-react-flow-app/src/help/manual.js). De laatste kolom verwijst naar [E2E-features](../my-react-flow-app/e2e/features/) en waar aangegeven naar [componentfeatures](../my-react-flow-app/tests/component/features/). Bestandsnamen zijn zonder `.feature` weergegeven.

| Volgorde en doelduur | Eén taak en zichtbaar eindresultaat | Handleiding | Bron voor de handeling |
|---|---|---|---|
| 1 · 24 s | **Selecteren met een kader**. Precies twee kaarten blijven geselecteerd. | `select` | `selection-model` → “Dragging a selection box selects the enclosed nodes” |
| 2 · 30 s | **Filteren**. Begin zonder open kaart, open Search, typ `is a:band` en kies Filter. Vier bands blijven over. Clear herstelt het overzicht. | `find-show-only`, `find-filter-row` | `search-and-filter` → “A second user's map is unchanged while the first user filters”, component `map-filter` voor Clear |
| 3 · 20 s | **Zoeken op titel**. Typ Luna en open Luna Rivers uit de resultaten. Het paneel opent. | `find-box`, `find-open` | Component `search-box`, `graph-rendering` voor het openen van een kaart |
| 4 · 18 s | **Selectie aanpassen**. Voeg met Shift-klik één kaart toe en haal die er weer uit. | `key-shift-click`, `select` | `selection-model` voor Shift-klik en component `selection-model` voor het wisselen |
| 5 · 18 s | **Samen verplaatsen**. Sleep één geselecteerde kaart. De groep behoudt haar onderlinge afstand. | `move-together` | `selection-model` → “Dragging a marquee-selected node moves the whole selection (batch move)”, `node-dragging` voor de sleepbeweging |
| 6 · 25 s | **Kaarten verbinden**. Wijs een kaart aan en sleep van een aansluitpunt naar de andere kaart. De pijl verschijnt. | `relation-connect` | `connectable-node-handles` → “Dropping on a target handle creates an edge” |
| 7 · 20 s | **Wikitekst vet maken**. Selecteer een woord en kies Bold op de zwevende werkbalk. | `wiki-format` | Component `wiki-floating-toolbar`, `wiki-collaboration` voor het resultaat van de opmaak |
| 8 · 30 s | **Een groep kopiëren en plakken**. De kopieën verschijnen bij de aanwijzer met hun onderlinge relatie. | `concept-copy-paste`, `paste-where` | Component `graph-clipboard`, `copy-paste` voor de opgeslagen kopieën |
| 9 · 20 s | **Een rij maken**. Kies Layout → Make row. Alleen de geselecteerde kaarten schuiven op één rij. | `layout-rows-columns` | Component `graph-layout-tools` |
| 10 · 18 s | **Een verplaatsing terugdraaien**. Undo zet de kaart terug op haar vorige plek. | `undo` | `undo-collaboration` → “Mod+Z on the canvas undoes a move in the real app” |

Beoordeel na 1 en 2 of de aanpak zowel een muisgebaar als een tekstveld en knoppen aankan. Maak daarna 3–7 voor de eerste publicatie. Voeg 8–10 toe na de eerste feedback. Volgende kandidaten zijn een wikilink invoegen (`wiki-link-concept`), verborgen buren tonen (`find-plus-n`) en een titel wijzigen (`concept-rename`).

De 40 E2E-bestanden zijn geen opnamelijst. Zo gaat `layout-controls.feature` over het synchroniseren van kaartondertitels. Bij kopiëren en filteren bewijst E2E ook opslag of samenwerking. De tutorial volgt alleen de gebruiker die de handeling uitvoert. Aanmelden, testvoorbereiding en een tweede browser blijven buiten beeld.

## 3. Gereedschap en kosten

| Onderdeel | Afweging en keuze |
|---|---|
| Script en stappen | Schrijf de eerste vier zinnen en stappen met de hand naast de handleiding en controleer ze in de editor. Bij uitbreiding kan **`openai/gpt-6.1-sol` via OpenRouter** een tweetalig concept inkorten of vertalen. Laat een mens de termen en betekenis controleren. Alleen bij een lastig verschil tussen gedrag en documentatie is een tweede analyse met `openai/gpt-6.3-astra` het overwegen waard. Heropname gebruikt de goedgekeurde tekst rechtstreeks. |
| Opname | **Playwright met Chromium** bestuurt de echte productiebuild op de lokale Compose-stack. Een handmatige opname in OBS of QuickTime kost geen extra softwarelicentie en is snel voor één film. Bij elke wijziging moet iemand opnieuw slepen, timen en monteren. De bestaande `test:e2e:demo` vertraagt alle acties met 500 ms en biedt onvoldoende regie over afzonderlijke bewegingen. Gegenereerde UI-beelden kunnen labels en gedrag verzinnen. |
| Montage | **FFmpeg en ffprobe** verzorgen uitsnede, beweging, geluid, export en meting. Beide zijn hier beschikbaar, inclusief libx264. Een volledige FFmpeg-installatie is de enige extra lokale gereedschapseis naast de bestaande testomgeving. De recorder van Playwright alleen levert geen afgewerkte tweetalige montage. Een aparte React-videolaag zoals Remotion zou extra pakketten en onderhoud vragen. |
| Stem | Probeer **`elevenlabs/eleven-multilingual-v2`** voor rustige uitleg en vergelijk dezelfde zinnen met **`elevenlabs/eleven-flash-v2.5`**. Beide gaan uitsluitend via OpenRouter en ondersteunen Nederlands en Engels. Kies per taal de duidelijkste stem, bij gelijke kwaliteit Flash. Een eigen menselijke opname heeft geen modelkosten en geeft volledige regie, maar vraagt bij tekstwijzigingen opnieuw opnametijd. |
| Ondertitels en controle | Maak WebVTT en het transcript uit de goedgekeurde zinnen en gemeten timing. Een transcriptiemodel zou opnieuw moeten raden hoe namen en toetsen gespeld worden. Controleer automatisch de UI-toestand, lengte, audiostream en ondertiteltijden. Laat een mens de uitspraak, het camerawerk en de begrijpelijkheid beoordelen. |

**Raming in USD, 17 december 2026.** Bij 500 tekens per taal kost één tweetalige tutorial met Multilingual v2 $0,08 en met Flash $0,04. Tien onderwerpen kosten respectievelijk $0,80 of $0,40 aan eenmalige spraak. Beide modellen vergelijken voor één onderwerp kost bij die lengte samen $0,12. Bij ongewijzigde tekst en bewaarde audio kost een nieuwe opname **$0 aan modelgebruik**.

Een optionele tekstbewerking van 4.000 invoer- en 1.000 uitvoertokens kost op basis van de opgegeven OpenRouter-tarieven $0,018 met Sol ($2/$10 per miljoen) en $0,072 met Astra ($8/$40). Handmatig schrijven kost $0 aan tokens. Menselijke redactietijd, eventuele betaaltoeslagen, rekentijd en dataverkeer komen daar afzonderlijk bij. Reken voor de beoordeling van een korte tweetalige clip voorlopig op 5–10 minuten en meet dit in de proef.

Prijzen en beschikbaarheid zijn nagegaan bij [Multilingual v2](https://openrouter.ai/elevenlabs/eleven-multilingual-v2) en [Flash v2.5](https://openrouter.ai/elevenlabs/eleven-flash-v2.5). Zie ook de [OpenRouter-spraakcatalogus](https://openrouter.ai/api/v1/audio/speech/models), [spraak-API](https://openrouter.ai/docs/guides/overview/multimodal/tts) en [taallijst](https://elevenlabs.io/docs/overview/models). Controleer de gekozen stem en prijs opnieuw voor de proef. Er is nog geen stem beluisterd.

## 4. Eén commando om opnieuw op te nemen

Voorgestelde bediening vanuit `my-react-flow-app/`. Deze commando’s bestaan nog niet.

| Commando | Resultaat |
|---|---|
| `npm run help:videos -- select` | Maakt beide versies van de proef en toont de paden en meetresultaten. |
| `npm run help:videos` | Maakt de hele bibliotheek opnieuw, met één start van de stack. Toevoegen zodra er meerdere onderwerpen zijn. |
| `npm run help:videos -- --check` | Toont per onderwerp wat sinds de laatste goedkeuring veranderd is en waarom. Start geen browser en gebruikt geen betaalde dienst. |

**Houd de proef klein.** Eén kort opnamescenario, de teksten naast de stappen en één Node-script voor opname en export. Gebruik bestaande fixtures, ingebouwde Node-functies en FFmpeg. Geen nieuwe npm-pakketten, eigen scripttaal, videoservice of wijzigingen in de editor. Een opname is een demonstratie. De bestaande tests blijven eigenaar van het productgedrag.

1. **Bereid de gesproken zinnen voor.** Vraag per stap en taal alleen ontbrekende audio op via OpenRouter `POST /api/v1/audio/speech`. Bewaar die op basis van tekst, taal, model, stem en snelheid. Alleen de goedgekeurde zinnen gaan naar de dienst. Gebruik een sleutel buiten de frontend en buiten Git. Codex-toegang betekent niet vanzelf dat de opnametaak over een sleutel beschikt. Bij ontbrekende audio en geen toegang stopt de taak met een concrete melding.
2. **Start de bestaande stack.** Laat het script [run-test-stack.mjs](../scripts/run-test-stack.mjs) via `npm run test:e2e` aanroepen. Kies via het bestaande `E2E_FEATURES` uitsluitend de opnamefeature buiten `e2e/features/`. Geef één benoemd scenario, Chromium en één worker door. Zo blijven BDD-generatie, lokale poorten, afscherming van logs en opruimen bij de bestaande runner. Houd normale tests vrij van videowerk. Wijzig nooit `.features-gen` met de hand.
3. **Zet het beeld klaar.** Schakel video alleen voor opnamen in de [Playwright-configuratie](../my-react-flow-app/playwright.config.ts) in. Gebruik de standaardpagina van [GraphPage](../my-react-flow-app/e2e/fixtures/graph-page.ts) in een geïsoleerde muziekdatabase. Wacht op geladen lettertypen, stabiele layout en viewport. Gebruik vaste voorbeeldtitels en posities, lees werkelijke kaartgrenzen uit en controleer dat het startpunt leeg is. Gebruik de aanpak van `spreadTwoNodesForDrag()` met een derde zichtbare kaart voor het contrast. Toon alleen fictieve gegevens. Controleer ook de namen rechtsboven en de opslagstatus.
4. **Film op menselijk tempo.** Gebruik de echte muis- en toetsenbordacties. Voor React Flow werken gedoseerde `page.mouse`-bewegingen en `dragNode()`. Verdeel de beweging over de beoogde duur. Toon de cursor en klikring via een tijdelijke laag in de opnamepagina die muisacties doorlaat. Controleer per stap de verwachte kaart-ID’s of zichtbare bediening. Gebruik wachttijd voor leestempo, nooit om te raden of de app klaar is.
5. **Monteer automatisch.** Meet de lengte van beide stemmen per stap en reserveer genoeg tijd voor de langste plus een korte pauze. Leg de stapmomenten en het doelgebied vast. Markeer de start na de voorbereiding met een korte, herkenbare zwarte aanloop die FFmpeg detecteert en volledig wegknipt. Controleer de synchronisatie op de eerste klik en het laatste resultaat. Bij een ontbrekend startpunt of uitgelopen stap wordt de uitvoer afgekeurd. Sluit de browsercontext vóór verwerking van de WebM. Monteer het beeld één keer en combineer dat zonder nieuwe beeldcompressie met de twee audioversies.
6. **Lever lokaal op.** Meet de uiteindelijke bestanden met ffprobe. Keur een versie boven 60 seconden, ontbrekende audio of ondertitels buiten de speelduur af. Kort bij overschrijding de uitleg in of splits de taak. Schrijf per taal MP4, WebVTT en transcript plus een overzicht van duur, grootte en controlepunten naar de genegeerde map `test-results/help-videos/`. Toon fouten per onderwerp. Een mislukte opname vervangt nooit een goedgekeurde versie. Publiceren is een afzonderlijke stap.

De eerste proef gebruikt de standaardpagina. Sommige bestaande E2E-stappen maken via `createUserSession` een eigen browsercontext. Daar geldt de video-instelling van de standaardpagina niet vanzelf. Gebruik voor de filtertutorial de zoekbediening op dezelfde standaardpagina. `GraphPage.showOnly()` gebruikt Shift+Enter, dus klik voor de demonstratie van **Filter** daadwerkelijk op de knop.

## 5. Zien wat verouderd is

Voor de proef volstaat een lokale vergelijking met de bronbestanden van de eerste opname. Controleer specifiek `App.jsx` voor de selectie, `CustomNode.jsx` voor de kaarten, de bijbehorende CSS en het opnamescript. Bewaar hun controlesommen bij het meetrapport. Zo kan de proef ook wijzigingen vóór een commit signaleren.

Houd vanaf de eerste publicatie één kleine lijst in Git bij. Leg per video de primaire rij-ID, aanvullende rijen, opnameversie, laatste beoordeelde bronrevisie, gebruikte UI-bestanden en verwijzingen naar beide mediaversies vast. Gebruik dezelfde lijst voor de speler.

| Melding bij `--check` | Aanleiding | Actie |
|---|---|---|
| Ontbreekt | Een gepland onderwerp heeft nog geen goedgekeurde taalversie of uitvoer. | Maak de ontbrekende versie. |
| Opnieuw maken | Stappen, tekst, stem of montage zijn gewijzigd. | Genereer opnieuw. Hergebruik ongewijzigde audio. |
| Nakijken | Een gekoppelde handleidingrij, toets, figuur, feature of UI-bron verschilt sinds de beoordeling. | Toon het gewijzigde bestand en de geraakte onderwerpen. Neem opnieuw op bij zichtbaar verschil. |
| Geblokkeerd | Een rij is verdwenen, een handeling lukt niet of de uitvoer voldoet niet. | Herstel de oorzaak. Houd een misleidende clip uit Help. |
| Actueel | Beide versies zijn beoordeeld en de bekende bronnen zijn ongewijzigd. | Geen actie. |

Vergelijk met Git inclusief lokale wijzigingen. Bijvoorbeeld een wijziging aan `CustomNode.jsx` raakt de kaartvideo’s. Een verandering aan de algemene editorstijl of aan de recorder vraagt controle van de hele reeks. Toon bij onbekende bronrevisie of onduidelijke impact **Nakijken**. Een gewijzigd bestand bewijst op zichzelf geen zichtbaar verschil. Een gemiste afhankelijkheid blijft mogelijk.

Laat voor een zichtbare release de gebruiker de hele kleine reeks opnieuw genereren. Vergelijk per stap één stilstaand beeld met de goedgekeurde opname, naast elkaar en zonder wisselende tijdstippen. Bekijk de volledige clip bij afwijkingen of gewijzigde beweging. Werk de beoordeelde revisie pas bij na controle. Voeg automatische beeldvergelijking pas toe als handmatig vergelijken aantoonbaar tijd kost. Bij een nieuwe handleidingrij zonder video bespreekt de reviewer of beweging hier iets uitlegt.

## 6. Talen, afspelen en opslag

**Vaste uitspraakafspraak voor alle tutorials.** Sander spreekt in de Nederlandse uitleg Engelse woorden, knopnamen en zoektermen op zijn Engels uit. Het Engelse woord *band* klinkt als /bænd/ en *bands* als /bændz/. Gebruik zo nodig alleen voor de stem een uitspraakaanwijzing in `spoken`. Behoud de echte spelling in de editor, ondertitels en het transcript. Spreek technische invoer stap voor stap uit, met korte pauzes rond spaties en leestekens. Laat het typen die pauzes volgen. Houd de overige uitleg vlot.

- **Twee versies vanaf de eerste clip.** Spreek begrijpelijk Nederlands en Engels. Behoud in beide talen de echte Engelse knopnamen. Test de uitspraak van “Kennisbaas”, “Search”, “Filter”, “Clear” en “Shift”. Laat per taal een vloeiende spreker luisteren zonder beeld. Kies de stem pas als de instructie helder klinkt. Bij matige kwaliteit eerst herformuleren of een andere OpenRouter-stem proberen. Leg een stille of zelf ingesproken versie als keuze voor als geen stem voldoet.
- **Toegankelijkheid.** Geef elke versie passende, inschakelbare ondertitels en een zelfstandig leesbaar transcript in de juiste taal. Beschrijf in de stem ook het zichtbare resultaat. Maximaal twee korte regels per cue, mik op hooguit 17 tekens per seconde. Gebruik tekst en vorm naast kleur. Bied standaard videobediening, toetsenbordfocus, pauze, volume en volledig scherm. Start nooit automatisch. Laat bij minder beweging het stappenplan direct bereikbaar zijn. Vermeld bij synthetische spraak dat de stem met AI gemaakt is.
- **Beeld en geluid.** Probeer 2560 × 1440 als expliciete opname- én viewportmaat, met een uitsnede tot 1,33× voor 1920 × 1080-uitvoer. Beoordeel scherpte en vloeiendheid op de opnamemachine. Bij haperingen eerst het opnamegebied verkleinen en 1920 × 1080 naar 1280 × 720 vergelijken. Exporteer MP4 met H.264, yuv420p, AAC mono rond 96 kbit/s en faststart. Houd de oorspronkelijke beeldfrequentie aan. Richt op gelijkmatig geluid rond −16 LUFS en pieken onder −1 dBTP.
- **Omvang.** Bij 1,5 Mbit/s voor beeld plus 96 kbit/s voor spraak is 30 seconden circa 6 MB en 60 seconden circa 12 MB per taal. Meet de werkelijke omvang. Boven 12 MB eerst rustige delen en compressie bekijken en opnieuw op leesbaarheid toetsen. Tien onderwerpen van gemiddeld 30 seconden in twee talen vragen circa 120 MB. Duizend volledige weergaven van zo’n clip verbruiken circa 6 GB.
- **Bewaren.** Alleen scripts, teksten, timing en goedgekeurde verwijzingen in Git. Houd ruwe beelden lokaal en bewaar goedgekeurde spraakfragmenten buiten tijdelijke testuitvoer voor hergebruik. Gebruik bij publicatie bij voorkeur een aparte statische map onder dezelfde website, bijvoorbeeld `/help-media/<rij-id>/<inhoudshash>/`, buiten de frontendimage. Laat de bestaande Caddy-server deze map uitleveren. Bewaar oudere versies voor terugrollen. Controleer bytebereiken, `video/mp4`, `text/vtt` en een echte 404 bij ontbrekende bestanden. Controleer vooraf beschikbare serverruimte en verkeerstarief. Er is voor de proef geen hostingwijziging nodig.

## 7. Later in de helpknop

Voeg na goedkeuring van de eerste reeks een uitklapbare **Watch video · 0:24** toe bij de bijbehorende `ManualRow` in [HelpContent.jsx](../my-react-flow-app/src/help/HelpContent.jsx). Dezelfde rij staat in het dialoogvenster van de helpknop en de toets `?`, in zoekresultaten en op de openbare [HelpPage](../my-react-flow-app/src/help/HelpPage.jsx). De eerste clip is zo ook vindbaar via `/help/advanced/selection#select`. De bestaande links uit `helpLinks.js` blijven geldig.

Toon Nederlands en English als taalkeuze bij de speler. Laad alleen de gekozen video na openen. Stop afspelen bij sluiten of wisselen. De gebruiker kan de tekst en figuur blijven raadplegen, ook bij een laadfout. De PDF blijft zelfstandig leesbaar. Voeg pas een aparte video-index toe als zoeken per onderwerp tekortschiet. Houd rekening met het openbare karakter van de losse helppagina bij de beoordeling van elk beeld.

Volg [AGENTS.md](../AGENTS.md) bij iedere zichtbare wijziging. Werk de betreffende uitleg in `manual.js`, gewijzigde toetsen in `shortcuts.js` en gewijzigde tekeningen in `figures.jsx` in dezelfde commit bij. Documenteer de speler bij `screen-help` zodra hij beschikbaar is. Gebruik voor eventuele losse pictogramknoppen een toegankelijke naam en `Hint`. Plan en lokale opnametooling krijgen geen releasebericht. Voeg bij de zichtbare integratie na synchronisatie met `development` het volgende minorversienummer en de datum toe aan `releases.js`. Een bestaand bericht van die dag kan worden aangevuld.

Houd de proef buiten `src/help/`. Controleer vóór integratie de actuele wijzigingen van `origin/public-site` aan handleiding, figuren en releases en van `origin/import-export` aan de handleiding. Koppel op rij-ID en controleer verwijzingen opnieuw na samenvoeging. Reserveer nu geen versienummer.

## 8. Uitvoering en beslismomenten

1. **Na akkoord** één korte stemvergelijking in beide talen via OpenRouter. Beoordeel uitspraak, natuurlijk ritme en verstaanbaarheid. Kies de stemmen voordat de montage wordt vastgelegd.
2. **Maak alleen de selectieproef.** Volg de [testregels](../my-react-flow-app/CLAUDE.md). Laat eerst een kleine Vitest-unittest falen voor de tijdlijn, ondertitels, wijzigingsdetectie en de grens van 60 seconden. Maak daarna de minimale export werkend en controleer dat de test slaagt. Gebruik voor de opname één benoemd scenario. De bestaande selectiefeatures blijven de gedragstests.
3. **Bewijs herhaalbaarheid.** Maak de clip tweemaal met hetzelfde commando. Verander tussendoor lokaal en tijdelijk één zichtbare kaartstijl. Controleer dat de status dit signaleert, het nieuwe beeld de wijziging bevat en de stem wordt hergebruikt. Draai de tijdelijke stijlwijziging terug. Meet doorlooptijd, bestandsgrootte en kosten. Er mag geen handmatig knipwerk nodig zijn.
4. **Laat de proef beoordelen.** Een nieuwe kijker selecteert na één keer kijken precies twee kaarten. Controleer beide talen met geluid én gedempt. Let op een leesbaar raakpunt, vloeiende cursor, stilstaande camera tijdens slepen, gelijklopende uitleg, compleet einde en afwezigheid van test- of privégegevens. Pas eerst de proef aan als één van deze punten faalt.
5. **Voeg filteren toe** en controleer dat dezelfde werkwijze volstaat voor tekstinvoer en knoppen. Breid pas daarna uit naar de overige onderwerpen, de gezamenlijke statuslijst en de Help-integratie. Schrijf vóór de speler het falende componentgedrag in uitvoerbare Gherkin voor openen, taalkeuze, toetsenbord, sluiten en ontbrekende media. Controleer rij-ID’s en taalparen op unitniveau.

Een agent draait hooguit één gericht testbestand of één benoemd scenario. De gebruiker draait de grotere controles en meldt de uitkomst. Voor de latere Help-integratie zijn dit de opdrachten vanuit de repositoryroot.

```bash
cd my-react-flow-app
npm run test:unit -- tests/unit/help-content.test.js
npm run test:component -- tests/component/features/help-manual.browser.test.jsx tests/component/features/help-pages.browser.test.jsx tests/component/features/tooltips.browser.test.jsx
```

Bij akkoord is de eerste oplevering beperkt tot de tweetalige selectieproef en het bewijs dat opnieuw genereren werkt. Publicatie en wijzigingen aan de helpknop volgen na beoordeling van het resultaat.
