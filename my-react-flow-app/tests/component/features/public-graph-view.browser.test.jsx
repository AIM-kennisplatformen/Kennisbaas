import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect } from 'vitest';
import { useState } from 'react';
import { render } from 'vitest-browser-react';
import { http, HttpResponse } from 'msw';

import { mswWorker } from '../setup';

import { PublicGraphView } from '@/public/PublicGraphView';

const feature = await loadFeature('./public-graph-view.feature');
const STABLE_API = fakeApi();

const GRAPH = {
  'c-jazz': { concept_uuid: 'c-jazz', label: 'Bebop', type_name: 'genre', domain: 'jazz', position_x: 60, position_y: 60 },
  'c-bebop': { concept_uuid: 'c-bebop', label: 'Charlie Parker', type_name: 'musician', domain: 'jazz', position_x: 60, position_y: 260 },
  'c-rock': { concept_uuid: 'c-rock', label: 'Punk', type_name: 'genre', domain: 'rock', position_x: 60, position_y: 60 },
};

const ARROWS = [
  { arrow_uuid: 'a-1', source_concept_uuid: 'c-jazz', target_concept_uuid: 'c-bebop', label_forward: 'played by' },
];

/** A stand-in for the /public routes that projects exactly like the server. */
function fakeApi({ notFound = false, fieldName = 'domain', values = ['jazz', 'rock'] } = {}) {
  const reject404 = () => {
    const error = new Error('not found');
    error.status = 404;
    return Promise.reject(error);
  };
  const visible = (chosen) => Object.values(GRAPH)
    .filter((concept) => chosen.includes(concept.domain));

  return {
    fetchPublicDomains: () => (notFound ? reject404() : Promise.resolve({
      name: 'Music', field_name: fieldName, values,
    })),
    fetchPublicGraph: (_slug, chosen) => {
      if (notFound) return reject404();
      const concepts = visible(chosen);
      const ids = new Set(concepts.map((concept) => concept.concept_uuid));
      return Promise.resolve({
        concepts,
        arrows: ARROWS.filter((a) => ids.has(a.source_concept_uuid) && ids.has(a.target_concept_uuid)),
      });
    },
    fetchPublicWiki: (_slug, conceptUuid, chosen) => {
      if (!visible(chosen).some((concept) => concept.concept_uuid === conceptUuid)) {
        return reject404();
      }
      return Promise.resolve({ wiki_content: `# ${GRAPH[conceptUuid].label}\n\nAn article.` });
    },
  };
}

/** Holds the domain pick the way the route does, so the chooser really commits. */
function PublicRoute({ initialDomains = [], api }) {
  const [chosen, setChosen] = useState(initialDomains);
  return (
    <div style={{ width: 900, height: 620 }}>
      <PublicGraphView
        slug="music"
        knowledgebaseName="Music"
        chosenDomains={chosen}
        onChooseDomains={setChosen}
        api={api}
      />
    </div>
  );
}

describeFeature(feature, ({ Scenario }) => {
  Scenario('The visitor chooses domains before seeing any graph', ({ Then }) => {
    Then('no graph is shown until a domain is chosen, and choosing one reveals only that domain', async () => {
      const screen = await render(<PublicRoute api={fakeApi()} />);

      const chooser = screen.getByTestId('public-domain-chooser');
      await expect.element(chooser).toBeVisible();
      // A visitor should be told which knowledgebase they are entering, by name.
      await expect.element(chooser).toHaveTextContent('Music');
      await expect.element(screen.getByTestId('public-graph-view')).not.toBeInTheDocument();

      await screen.getByTestId('public-domain-option-jazz').click();
      await screen.getByTestId('public-domain-confirm').click();

      await expect.element(screen.getByTestId('public-concept-c-jazz')).toBeVisible();
      await expect.element(screen.getByTestId('public-concept-c-rock')).not.toBeInTheDocument();
    });
  });

  Scenario('Clicking a node opens its wiki page read-only', ({ Then }) => {
    Then('clicking concept "c-jazz" shows its wiki text with no editor and no toolbar', async () => {
      const screen = await render(<PublicRoute initialDomains={['jazz']} api={fakeApi()} />);

      await screen.getByTestId('public-concept-c-jazz').click();

      await expect.element(screen.getByTestId('public-wiki-content')).toHaveTextContent('An article.');
      // Read-only means there is nothing to type into and nothing to press.
      expect(document.querySelector('[contenteditable="true"]')).toBeNull();
      expect(document.querySelector('textarea')).toBeNull();
      expect(document.querySelector('[data-testid="wiki-toolbar"]')).toBeNull();
    });
  });

  Scenario('The visitor walks from a node to its neighbour', ({ Then }) => {
    Then('following the neighbour link from "c-jazz" makes "c-bebop" the read concept', async () => {
      const screen = await render(<PublicRoute initialDomains={['jazz']} api={fakeApi()} />);
      await screen.getByTestId('public-concept-c-jazz').click();

      await screen.getByTestId('public-neighbour-c-bebop').click();

      await expect.element(screen.getByTestId('public-wiki-panel'))
        .toHaveAttribute('data-concept-uuid', 'c-bebop');
      await expect.element(screen.getByTestId('public-wiki-content'))
        .toHaveTextContent('Charlie Parker');
    });
  });

  Scenario('Editing affordances are absent, not merely disabled', ({ Then }) => {
    Then('the public view renders no context menu, no rename input, and no delete control', async () => {
      const screen = await render(<PublicRoute initialDomains={['jazz']} api={fakeApi()} />);
      const node = screen.getByTestId('public-concept-c-jazz');
      await expect.element(node).toBeVisible();

      await node.click({ button: 'right' });
      await node.dblClick();

      // Absent, not disabled: a disabled control is still a control.
      expect(document.querySelector('[data-testid="graph-context-menu"]')).toBeNull();
      expect(document.querySelector('[data-testid="context-menu-delete-concept"]')).toBeNull();
      expect(document.querySelector('input[aria-label^="Rename"]')).toBeNull();
      // No mutating control exists in any state — the point is absence, so a
      // disabled one would fail this just as a live one would. (React Flow's
      // own zoom buttons may disable at the zoom limits; those mutate nothing.)
      const mutating = '[data-testid*="delete"], [data-testid*="rename"], [data-testid*="create"],'
        + ' [aria-label*="Delete"], [aria-label*="Rename"], [contenteditable]';
      expect(document.querySelectorAll(mutating).length).toBe(0);
    });
  });

  Scenario('A knowledgebase that is not published tells the visitor plainly', ({ Then }) => {
    Then('an unreadable knowledgebase shows a not-found notice instead of an empty graph', async () => {
      const screen = await render(<PublicRoute api={fakeApi({ notFound: true })} />);

      await expect.element(screen.getByTestId('public-not-found')).toBeVisible();
      await expect.element(screen.getByTestId('public-graph-view')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('public-domain-chooser')).not.toBeInTheDocument();
    });
  });

  Scenario('Changing the domain pick closes a wiki that is no longer in view', ({ Then }) => {
    Then('a concept read under one pick is not left on screen after picking another', async () => {
      // The panel is keyed to a concept, not to a pick. Switching domains used
      // to leave the previous concept's article on screen even though the
      // concept itself was no longer part of the projection the server sent.
      function SwitchablePick() {
        const [chosen, setChosen] = useState(['jazz']);
        return (
          <div style={{ width: 900, height: 620 }}>
            <button type="button" data-testid="switch-to-rock" onClick={() => setChosen(['rock'])}>
              rock
            </button>
            <PublicGraphView
              slug="music"
              chosenDomains={chosen}
              onChooseDomains={setChosen}
              api={STABLE_API}
            />
          </div>
        );
      }

      const screen = await render(<SwitchablePick />);
      await screen.getByTestId('public-concept-c-jazz').click();
      await expect.element(screen.getByTestId('public-wiki-panel'))
        .toHaveAttribute('data-concept-uuid', 'c-jazz');

      await screen.getByTestId('switch-to-rock').click();

      await expect.element(screen.getByTestId('public-concept-c-rock')).toBeVisible();
      await expect.element(screen.getByTestId('public-wiki-panel')).not.toBeInTheDocument();
    });
  });

  Scenario('The view settles instead of reloading itself forever', ({ Then }) => {
    Then('the loaders run once per visit rather than on every render', async () => {
      // Renders through the real fetch layer, with no api prop, because that is
      // where the defect lived: the default api object was built inline as a
      // default parameter, so every render gave it a fresh identity, the
      // effects depending on it re-ran, and the view never left "Loading". A
      // stub passed in from a test is stable and would hide that entirely.
      const counts = { domains: 0, graph: 0 };
      mswWorker.use(
        http.get('*/public/knowledgebases/music/domains', () => {
          counts.domains += 1;
          return HttpResponse.json({ field_name: 'domain', values: ['jazz', 'rock'] });
        }),
        http.get('*/public/knowledgebases/music/graph', () => {
          counts.graph += 1;
          return HttpResponse.json({
            concepts: [GRAPH['c-jazz']],
            arrows: [],
          });
        }),
      );

      const screen = await render(
        <div style={{ width: 900, height: 620 }}>
          <PublicGraphView slug="music" chosenDomains={['jazz']} onChooseDomains={() => {}} />
        </div>,
      );

      await expect.element(screen.getByTestId('public-concept-c-jazz')).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(counts.domains).toBe(1);
      expect(counts.graph).toBe(1);
    });
  });

  Scenario('The chosen domains survive a reload', ({ Then }) => {
    Then('entering with domains already in the URL skips the chooser and shows that projection', async () => {
      const screen = await render(<PublicRoute initialDomains={['rock']} api={fakeApi()} />);

      await expect.element(screen.getByTestId('public-concept-c-rock')).toBeVisible();
      await expect.element(screen.getByTestId('public-domain-chooser')).not.toBeInTheDocument();
      await expect.element(screen.getByTestId('public-concept-c-jazz')).not.toBeInTheDocument();
    });
  });
});
