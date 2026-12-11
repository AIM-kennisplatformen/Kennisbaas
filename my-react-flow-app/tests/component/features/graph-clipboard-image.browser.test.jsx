import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';

import { GraphWorkspace } from '../renderers/render-graph-workspace';
import { extractClipboardPayload, forEachSerializedNode } from '@/clipboard/graphClipboardFormat';
import { graphClipboardStore } from '@/clipboard/graphClipboardStore';
import { readWikiSnapshot } from '@/clipboard/wikiSnapshot';
import { captureGraphPng } from '@/clipboard/graphClipboardImage';

vi.mock('@/clipboard/graphClipboardImage', { spy: true });

const feature = await loadFeature('./graph-clipboard-image.feature');

/** An independent text editor receives all representations through a real paste, without clipboard-read permission. */
async function receiveClipboard() {
  const receiver = document.createElement('div');
  receiver.contentEditable = 'true';
  document.body.append(receiver);
  let received;
  receiver.addEventListener('paste', (event) => {
    event.preventDefault();
    received = {
      html: event.clipboardData.getData('text/html'),
      text: event.clipboardData.getData('text/plain'),
      image: [...event.clipboardData.items].find((item) => item.type === 'image/png')?.getAsFile(),
    };
  });
  try {
    receiver.focus();
    await userEvent.paste();
    return received;
  } finally {
    receiver.remove();
  }
}

describeFeature(feature, ({ AfterEachScenario, ScenarioOutline, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    graphClipboardStore.forget();
    vi.mocked(captureGraphPng).mockReset();
  });

  ScenarioOutline('Copy and cut offer editable concepts and a picture together', ({ Given, When, Then, And }, variables) => {
    let screen;
    let document;
    Given('two selected concepts, one with a formatted wiki article', async () => {
      screen = await render(<GraphWorkspace clipboard
        clipboardToolbar={variables.surface === 'toolbar'}
        initialSelectedIds={['entity-a', 'entity-b']}
        initialWiki="# Luna Rivers\n\n**Private article text**"
        onDocumentReady={(value) => { document = value; }}
      />);
      await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
      await expect.poll(() => readWikiSnapshot(document, 'entity-a') !== null).toBe(true);
    });
    When('I "<action>" them using the "<surface>"', async () => {
      if (variables.surface === 'keyboard') {
        if (variables.action === 'copy') await userEvent.copy();
        else await userEvent.cut();
      } else if (variables.surface === 'toolbar') {
        await screen.getByTestId(`clipboard-${variables.action}-button`).click();
      } else {
        await screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
        await screen.getByTestId(`context-menu-${variables.action}`).click();
      }
      await expect.element(screen.getByTestId('graph-announcer')).toHaveTextContent(
        variables.action === 'copy' ? '2 concepts copied' : '2 concepts cut',
      );
    });
    Then('another application receives a PNG, the concept titles and the editable graph with its wiki article', async () => {
      const received = await receiveClipboard();
      expect(received.image?.type).toBe('image/png');
      const bitmap = await createImageBitmap(received.image);
      // Both seeded cards and their separation fit, independently of the canvas's current zoom.
      expect(bitmap.width).toBeGreaterThan(400);
      expect(bitmap.height).toBeGreaterThan(140);
      bitmap.close();
      expect(received.text).toBe('Luna Rivers\nThe Neon Collective');
      const result = extractClipboardPayload(received.html);
      expect(result.status).toBe('ok');
      expect(result.payload.concepts.map(({ id }) => id)).toEqual(['entity-a', 'entity-b']);
      expect(result.payload.relations.map(({ id }) => id)).toEqual(['edge-a-b']);
      const wiki = result.payload.concepts.find(({ id }) => id === 'entity-a').wiki;
      expect(JSON.stringify(wiki)).toContain('Private article text');
      const nodes = [];
      forEachSerializedNode(wiki, (node) => nodes.push(node));
      expect(nodes.find((node) => node.type === 'heading')?.tag).toBe('h1');
      expect(nodes.find((node) => node.text === 'Private article text')?.format & 1).toBe(1);
    });
    And('the source concepts are "<state>"', () => {
      expect([...document.getMap('entities').keys()]).toEqual(
        variables.state === 'present' ? ['entity-a', 'entity-b'] : [],
      );
    });
  });

  Scenario('A pending cut cannot overwrite a newer text copy', ({ Given, When, Then }) => {
    let screen;
    let graphDocument;
    let releaseImage;
    let writeFinished;
    Given('a cut from the menu is waiting for its picture', async () => {
      screen = await render(<GraphWorkspace clipboard initialSelectedIds={['entity-b']}
        onDocumentReady={(value) => { graphDocument = value; }} />);
      await expect.element(screen.getByTestId('rf__node-entity-b')).toBeVisible();
      vi.mocked(captureGraphPng).mockImplementationOnce(() => new Promise((resolve) => { releaseImage = resolve; }));
      const originalWrite = navigator.clipboard.write.bind(navigator.clipboard);
      const spy = vi.spyOn(navigator.clipboard, 'write').mockImplementation((items) => {
        // Control serialization timing without depending on a permission prompt
        // while the image is held. The normal scenarios use the real write API.
        const result = Promise.all(items.map((item) => item.getType('image/png'))).then(() => originalWrite(items));
        writeFinished = result.catch(() => {});
        return result;
      });
      await screen.getByTestId('rf__node-entity-b').click({ button: 'right' });
      await screen.getByTestId('context-menu-cut').click();
      expect(graphDocument.getMap('entities').has('entity-b')).toBe(true);
      spy.mockRestore();
    });
    When('I copy some text before the picture finishes', async () => {
      const source = document.createElement('textarea');
      source.value = 'newer text copy';
      document.body.append(source);
      source.select();
      await userEvent.copy();
      source.remove();
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      releaseImage(await new Promise((resolve) => canvas.toBlob(resolve)));
      await writeFinished;
    });
    Then('the clipboard keeps that text and the cut concepts stay on the map', async () => {
      const received = await receiveClipboard();
      expect(received.text).toBe('newer text copy');
      expect(received.image).toBeUndefined();
      expect([...graphDocument.getMap('entities').keys()]).toEqual(['entity-a', 'entity-b']);
      expect(graphDocument.getMap('edges').has('edge-a-b')).toBe(true);
      expect(graphClipboardStore.getCutRecord()).toBeNull();
    });
  });
});
