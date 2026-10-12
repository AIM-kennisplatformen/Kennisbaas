# Voortgang per user story

Een overzicht voor de productowner: per user story en per acceptatiecriterium wat werkt, wat in de maak is en wat al met gebruikers is getest. Techniek staat standaard uit. Het overzicht is een pagina op claude.ai; deze map bevat wat nodig is om die pagina opnieuw te maken.

## Waar de gegevens vandaan komen

| Wat | Bron |
| --- | --- |
| Titel, user story en acceptatiecriteria | `user-stories/NNN-*.md` |
| Persona, onderdeel, functie of techniek, bewijs per criterium | `register.json` in deze map, met de hand bijgehouden |
| Stand van editor- en beheer-stories | Het GitHub-projectbord (project 2), via `gh` |
| Stand van de Knowledge Cloud-stories | De uitvoer van `node knowledge-cloud/e2e.mjs` |
| De 62 stories van het oude PRD | `docs/prd-vs-poc/matrix/stories.md` (nu nog op branch `docs/prd-gap-analysis`) |
| Resultaten van gebruikerstests | Ingevuld op de pagina zelf; bij elke release overgenomen in deze map |

Een issue op het bord met hetzelfde nummer en dezelfde titel als een story in de repo telt als dezelfde story. Tot en met 030 is dat zo. Vanaf 031 gebruiken bord en repo andere nummers; die bord-items staan in het overzicht onder hun issuenummer.

## Verversen

Vanuit de root van de repo, met `gh` ingelogd:

```bash
cd my-react-flow-app && node ../knowledge-cloud/e2e.mjs > /tmp/cloud-e2e.log; cd ..
python3 user-stories/voortgang/build.py --e2e-log /tmp/cloud-e2e.log --out /tmp/voortgang.html
```

Daarna de pagina opnieuw publiceren op hetzelfde adres. Het script meldt elke genoemde check die niet in de testrun voorkomt, ook als een andere check voor hetzelfde criterium wel geslaagd of gefaald is. Dan is het bewijs in `register.json` niet volledig bevestigd door die run.

## Wanneer

- Bij elke release van de Knowledge Cloud.
- Na een gebruikerstest, om de resultaten van de pagina in deze map vast te leggen.
- Als iemand de editor-tests heeft gedraaid; de uitkomst gaat dan in `register.json`.

## Een criterium bijhouden

Voor stories met `acs` in `register.json` geldt per criterium: `status` is `ja`, `deels` of `nee`, en `bewijs` begint met `test:` gevolgd door de exacte namen van de checks, gescheiden door `;`. Faalt een genoemde check in de laatste run, dan zet het script het criterium automatisch op "nog niet".
