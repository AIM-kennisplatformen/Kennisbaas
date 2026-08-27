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
