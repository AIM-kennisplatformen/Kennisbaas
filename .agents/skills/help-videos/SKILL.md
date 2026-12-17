---
name: help-videos
description: Maak of wijzig tweetalige Kennisbaas-videotutorials voor DEMAND. Gebruik bij opnames van de editor, voice-overs, uitspraak, timing, ondertitels en videoweergave in Help.
---

# Kennisbaas-helpvideo’s

Volg [AGENTS.md](../../../AGENTS.md) en [CLAUDE.md](../../../my-react-flow-app/CLAUDE.md). Hergebruik de bestaande productie vanuit `my-react-flow-app/`. Zie het [videoplan](../../../plans/help-videos-plan.md) voor de onderwerpen. De goedgekeurde clip `select` is de actuele stijlreferentie.

**Stop nooit audio, video of grote binaire data in de chat, ook niet als base64 of input_audio.** Lees alleen tekstuitvoer van ffprobe en ffmpeg. Probeer voor beeldcontrole eerst één kleine PNG. Mislukt dat, gebruik geen beelden meer. Geef de gebruiker het bestandspad om zelf te kijken en luisteren.

## Regie en uitspraak

- Laat Lily rustig en natuurlijk klinken, ook in de welkomstvideo. Schrijf korte Engelse zinnen met één gedachte per zin. Gebruik 95% van haar oorspronkelijke tempo en minstens 0,7 seconde pauze tussen stappen. Houd Sander vlot.
- Noem in de eerste gesproken zin van elke tutorial wat de kijker gaat doen. Controleer ook zonder de titel in beeld of het doel direct duidelijk is, vooral bij de overgang tussen twee onderwerpen in **Play all**.
- Eén handeling per clip, vlot en toegankelijk voor een technisch team. Film de echte editor in light mode met fictieve gegevens. Behoud de rustige zoom, zichtbare cursor, klikring, lichte Knowledge Cloud-stijl, DEMAND-logo linksboven en subtiele titel rechtsboven. Laat een starthint minstens drie seconden leesbaar en laat hem vóór de klik verdwijnen.
- Lever Nederlands met Sander en Engels met Lily. Laat Sander Engelse woorden en knoppen op zijn Engels uitspreken. Gebruik in `help-videos/lessons.mjs` alleen voor de stem `spoken[i]` als uitspraak afwijkt, bijvoorbeeld “bènd” voor “band”. Bewaar de exacte Engelse spelling in beeld, `lines`, ondertitels en transcript.
- Dicteer technische invoer in korte delen. Benoem spaties en leestekens. Laat het typen de pauzes volgen, zoals bij `is a:band` in `find-show-only`. Controleer na een stemwijziging de timing opnieuw.

## Eigen eindcontrole per video

- **Vóór de stemopname** lees je per taal de volledige spreektekst in volgorde, inclusief de vervangingen uit `spoken`. Controleer de opening, elke overgang en het slot op ritme, dubbelzinnige klemtoon en onnodige herhaling. Vermijd “in kaart” gevolgd door “Elke kaart”. Kies bij twijfel een directe zin zoals “Probeer het zelf”. Behoud herhaling die de kijker nodig heeft om een knop of resultaat te herkennen.
- **Na de montage** controleer je zelf beide uiteindelijke MP4’s, ook bij een kleine correctie. Vergelijk per zin de gesproken tekst uit het script, ondertitels, transcript en de zichtbare handeling. Meet met ffmpeg de werkelijke stiltes binnen en tussen zinnen. Let ook op een gejaagde zin met een lange pauze erna. Controleer met kleine losse frames of de juiste kaart, knop of invoer op dat moment zichtbaar en leesbaar is.
- **Vóór oplevering** herstel je gevonden problemen binnen de opdracht en het budget en controleer je de gewijzigde scènes opnieuw. Meld resterende twijfels met taal, tijdstip en concrete woorden. Pauzeduur en volume bewijzen geen natuurlijke uitspraak of klemtoon. Maak duidelijk wat je hebt gemeten en wat je niet op gehoor kon beoordelen. Schuif de controle niet standaard door naar de gebruiker.

## Maken en controleren

1. Koppel de les aan een bestaande rij-ID uit `src/help/manual.js`. Houd de vier stappen in beide talen gelijk. De welkomstvideo `screen-map` volgt één voorbeeld in acht scènes. Laat `e2e/steps/help-video.steps.ts` de echte handeling en het resultaat controleren. Gebruik de bestaande recorder en montage in `help-videos/select.mjs`.
2. Controleer wijzigingen met `npm run help:videos -- --check`. Een wijziging in een gedeeld script kan ook ongewijzigde onderwerpen markeren. Bekijk eerst welke clips geraakt zijn. Maak gericht één onderwerp met bijvoorbeeld `npm run help:videos -- find-show-only`. Zonder rij-ID wordt de hele reeks gemaakt. Met `--draft` blijft de stille proef in `test-results/help-videos/`.
3. Gebruik voor spraak uitsluitend OpenRouter. Hergebruik `../.cache/help-videos/speech/`. Controleer vóór `--speak` de ontbrekende tekst, actuele tarieven, toestemming en eerdere uitgaven. Lees de lokale stand in `../.cache/help-videos/budget.md` als die beschikbaar is en werk die bij na betaalde opnames. Vraag vooraf toestemming voor overschrijding. Gebruik `OPENROUTER_CODEX_KEY` alleen bij OpenRouter en toon de sleutel nooit.
4. Controleer beide exports in `test-results/help-videos/` op maximaal 1920 × 1080, maximaal 60 seconden, gelijklopende spraak en ondertitels, circa −16 LUFS en pieken onder −1 dBTP. Gebruik `silencedetect` voor pauzes.
5. Controleer de betreffende rij in Help op klein formaat en volledig scherm. Controleer taalwisseling, ondertitels, transcript en stoppen bij sluiten. Werk een meegeleverd zipbestand ook bij. Lever in Git onder `public/help-media/` de actuele `index.json` en per onderwerp alleen de bijbehorende MP4, VTT, TXT en JPG in beide talen. Vite en Docker nemen deze mee in de applicatie. Houd opnames, eerdere versies, spraakfragmenten en zipbestanden lokaal.
6. **Play all** volgt automatisch de volgorde van `manualRows()` in `src/help/manual.js`. Een nieuwe video komt na het vernieuwen van de pagina in de reeks zodra de catalogus bij dezelfde rij-ID een definitieve versie bevat. De eerste regel van het transcript is de hoofdstuktitel. Controleer de overgang naar het nieuwe hoofdstuk in beide talen.
