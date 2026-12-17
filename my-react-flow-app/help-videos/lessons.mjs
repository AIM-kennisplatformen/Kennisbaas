// Keys are manual row IDs. Only speech uses spoken[i] in place of lines[i].
// In Dutch narration, keep the English pronunciation of English words and controls.
export const lessons = {
  'screen-map': {
    shots: [5, 5, 5, 5, 5.8, 6, 6.2, 5],
    nl: { title: 'Welkom bij Kennisbaas', lines: [
      'Welkom bij Kennisbaas.\nHier deel je kennis met je team.',
      'Elke kaart gaat over één onderwerp,\nzoals de muzikant Luna Rivers.',
      'Volg de pijlen. Je ziet meteen\nin welke band Luna speelt.',
      'Klik op Luna. In de wiki lees je haar verhaal\nen vul je het aan.',
      'Luna schreef een nieuw nummer.\nSleep een stip naar een lege plek.',
      'Kies het type, geef de pijl een naam\nen vul de titel in.',
      'Met Search vind je het nummer\nBlue Sky zo weer terug.',
      'Probeer het zelf.\nOnder Help vind je korte video’s.',
    ], spoken: { 2: 'Volg de pijlen. Je ziet meteen in welke bènd Luna speelt.' } },
    en: { title: 'Welcome to Kennisbaas', lines: [
      'Welcome to Kennisbaas.\nExplore what your team knows.',
      'Each card covers one topic,\nlike the musician Luna Rivers.',
      'Follow the arrows to see\nwhich band Luna plays in.',
      'Click Luna to read her story\nand add to her wiki.',
      'Luna wrote a new song.\nDrag from a dot to an empty spot.',
      'Choose a type, name the arrow,\nthen enter the song title.',
      'Use Search to find Blue Sky again.',
      'Your turn. You’ll find short videos\nunder Help.',
    ] },
  },
  select: {
    nl: { title: '2 kaarten selecteren', hint: 'Begin op een lege plek.', lines: [
      'Twee kaarten selecteren doe je als volgt.',
      'Houd de muisknop ingedrukt\nen sleep een kader over de kaarten.',
      'Kijk naar de tweede kaart.\nHet kader hoeft alleen de rand te raken.',
      'Laat los.\nDe twee kaarten blijven geselecteerd.',
    ] },
    en: { title: 'Select two cards', hint: 'Start on an empty spot.', lines: [
      'Selecting two cards?\nStart on an empty spot.',
      'Hold down the mouse button\nand drag a box across the cards.',
      'Watch the second card.\nThe box only needs to touch its edge.',
      'Release the mouse button.\nBoth cards stay selected.',
    ] },
  },
  'find-show-only': {
    nl: {
      title: 'Filteren op type',
      spoken: {
        1: 'Typ “is”. Dan een spatie en de letter A. Typ een dubbele punt. Typ “bènd”. Druk op Escape.',
        2: 'Klik op Filter. Je ziet alleen de vier bènds.',
      },
      lines: [
        'Klik links op Search om te filteren.',
        'Typ is a:band met een spatie tussen is en a.\nDruk op Escape.',
        'Klik op Filter. Je ziet alleen de vier bands.',
        'Druk op Escape en klik op Clear.\nAlles is weer zichtbaar.',
      ],
    },
    en: {
      title: 'Filter by type',
      spoken: {
        1: 'Type the word “is”. Add a space and the letter A. Then a colon. Then the word “band”. Press Escape.',
      },
      lines: [
        'Open Search on the left to filter the map.',
        'Type is a:band with a space between is and a.\nPress Escape.',
        'Click Filter. Only the four bands remain.',
        'Press Escape, then click Clear\nto show all the cards.',
      ],
    },
  },
  'find-box': {
    nl: { title: 'Zoeken op titel', lines: [
      'Zoek een kaart op titel.\nKlik links op Search.',
      'Typ een deel van de titel, bijvoorbeeld Luna.',
      'Klik in de resultaten op Luna Rivers.',
      'De kaart komt in beeld en de wiki opent.',
    ] },
    en: { title: 'Find a card by title', lines: [
      'To find a card by title,\nclick Search on the left.',
      'Type part of the title, like Luna.',
      'Click Luna Rivers in the results.',
      'The card comes into view and its wiki opens.',
    ] },
  },
  'key-shift-click': {
    nl: { title: 'Je selectie aanpassen', lines: [
      'Zo pas je de selectie aan.\nLuna is al geselecteerd.',
      'Houd Shift ingedrukt en klik op Aria.',
      'Klik met Shift nog eens op Aria.',
      'Nu is alleen Luna geselecteerd.',
    ] },
    en: { title: 'Change your selection', lines: [
      'Let’s change the selection.\nLuna is already selected.',
      'Hold Shift and click Aria to add her.',
      'Keep holding Shift and click Aria again.',
      'Now only Luna is selected.',
    ] },
  },
  'move-together': {
    nl: { title: 'Kaarten samen verplaatsen', tempo: { 1: 0.90, 2: 0.98 }, lines: [
      'Zo verplaats je twee geselecteerde\nkaarten tegelijk.',
      'Pak een van de twee vast met de muis.',
      'Sleep de kaart en laat los op de nieuwe plek.',
      'De afstand tussen de kaarten blijft gelijk.',
    ] },
    en: { title: 'Move cards together', tempo: { 1: 0.87, 2: 0.81 }, lines: [
      'Here’s how to move two selected cards\ntogether.',
      'Press and hold the mouse button on either card.',
      'Drag the card to a new spot and let go.',
      'The spacing between the cards stays the same.',
    ] },
  },
  'relation-connect': {
    nl: { title: 'Kaarten verbinden', tempo: { 1: 0.90, 2: 0.98 }, lines: [
      'Zo verbind je twee kaarten.\nWijs de eerste aan.',
      'Pak een stip op de rand van de kaart.',
      'Sleep naar de tweede kaart en laat los.',
      'Geef de pijl een naam en druk op Enter.',
    ] },
    en: { title: 'Connect two cards', tempo: { 1: 0.80, 2: 0.82 }, lines: [
      'To connect two cards,\npoint to the first one.',
      'Grab a dot on the edge of the card.',
      'Drag it to the second card and let go.',
      'Name the arrow and press Enter.',
    ] },
  },
  'wiki-format': {
    nl: { title: 'Tekst vet maken', lines: [
      'Zo maak je tekst vet.\nOpen de wiki van een kaart.',
      'Selecteer de tekst die je wilt opmaken.',
      'Klik op Bold in de werkbalk die verschijnt.',
      'De geselecteerde tekst is nu vet.',
    ] },
    en: { title: 'Make text bold', lines: [
      'To make text bold,\nopen a card’s wiki.',
      'Select the text you want to format.',
      'Click Bold in the toolbar that appears.',
      'The selected text is now bold.',
    ] },
  },
  'layout-rows-columns': {
    nl: { title: 'Kaarten op één rij zetten', lines: [
      'Zet kaarten op één rij.\nSelecteer ze eerst.',
      'Klik rechtsonder op Layout.',
      'Kies Make row om ze op één rij te zetten.',
      'De derde kaart blijft op zijn plek.',
    ] },
    en: { title: 'Arrange cards in a row', lines: [
      'To line up cards in a row,\nselect them first.',
      'Click Layout in the bottom right corner.',
      'Choose Make row to line them up.',
      'The third card stays in place.',
    ] },
  },
  undo: {
    nl: { title: 'Een verplaatsing terugdraaien', lines: [
      'Met Undo zet je een kaart terug\nop de vorige plek.',
      'Wijs rechtsonder de pijl naar links aan.',
      'Klik op Undo om de verplaatsing terug te draaien.',
      'De kaart staat weer op de oude plek.',
    ] },
    en: { title: 'Undo a move', lines: [
      'Use Undo to return a card\nto its previous position.',
      'Point to the left arrow in the bottom right corner.',
      'Click Undo to reverse the move.',
      'The card is back where it started.',
    ] },
  },
  'concept-copy-paste': {
    nl: {
      title: 'Een groep kopiëren en plakken',
      spoken: {
        1: 'Kopieer met Control C. Op een Mac gebruik je Command C.',
        3: 'Plak met Control V of Command V. De pijl gaat mee.',
      },
      lines: [
        'Zo kopieer en plak je twee kaarten\nmet hun pijl.',
        'Kopieer met Ctrl+C.\nOp een Mac gebruik je Command+C.',
        'Wijs de plek aan waar je de kopieën wilt.',
        'Plak met Ctrl+V of Command+V.\nDe pijl gaat mee.',
      ],
    },
    en: {
      title: 'Copy and paste a group',
      spoken: {
        1: 'Copy with Control C. On a Mac, use Command C.',
        3: 'Paste with Control V or Command V. The arrow is copied too.',
      },
      lines: [
        'Let’s copy and paste both cards\nalong with the arrow.',
        'Copy with Ctrl+C.\nOn a Mac, use Command+C.',
        'Point to where you want the copies to go.',
        'Paste with Ctrl+V or Command+V.\nThe arrow is copied too.',
      ],
    },
  },
}
