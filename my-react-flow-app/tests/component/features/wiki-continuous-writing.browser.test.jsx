import { describeFeature, loadFeature } from '@amiceli/vitest-cucumber/browser';
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react/pure';
import * as Y from 'yjs';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import {
  createBindingV2__EXPERIMENTAL,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';

import { GraphWorkspace } from '../renderers/render-graph-workspace';

const feature = await loadFeature('./wiki-continuous-writing.feature');
const NOTES = [
  'Bob added the first shared wiki transport note.',
  'Alice added a shared wiki transport note.',
  'Alice added a durably accepted recovery note.',
];
let screen;
let document;
let errors;
let warnings;
const REMOTE_TEXT = 'A remote character stream keeps every accepted letter. '.repeat(4);
let plainEditors = [];
let plainPair;
let recursive;

function plainEditor(namespace) {
  const reported = [];
  const editor = createEditor({
    namespace,
    onError: (error) => { reported.push(error.message); },
    onWarn: (warning) => { reported.push(String(warning?.message ?? warning)); },
  });
  const state = { editor, reported, dispose: () => {} };
  plainEditors.push(state);
  return state;
}

function plainBinding(namespace) {
  const state = plainEditor(namespace);
  const doc = new Y.Doc();
  const rootName = 'wiki-root-plain';
  const provider = {
    awareness: {
      getLocalState: () => null, getStates: () => new Map(),
      on() {}, off() {}, setLocalState() {},
    },
  };
  const binding = createBindingV2__EXPERIMENTAL(state.editor, rootName, doc, new Map([[rootName, doc]]), { rootName });
  const removeUpdate = state.editor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
    syncLexicalUpdateToYjsV2__EXPERIMENTAL(binding, provider, prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags);
  });
  const receive = (events, transaction) => {
    if (transaction.origin !== binding) syncYjsChangesToLexicalV2__EXPERIMENTAL(binding, provider, events, transaction, false);
  };
  binding.root.observeDeep(receive);
  state.dispose = () => {
    removeUpdate();
    binding.root.unobserveDeep(receive);
    doc.destroy();
  };
  return { ...state, doc, rootName };
}

function transfer(source, target) {
  Y.applyUpdate(target.doc, Y.encodeStateAsUpdate(source.doc, Y.encodeStateVector(target.doc)), 'remote-transfer');
}

function inMessageTask(operation) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      try {
        operation();
        channel.port1.postMessage(null);
      } catch (error) {
        channel.port1.postMessage(String(error));
      }
    };
    channel.port2.onmessage = ({ data }) => {
      channel.port1.close();
      channel.port2.close();
      if (data === null) resolve();
      else reject(new Error(data));
    };
    channel.port2.postMessage(null);
  });
}

function textOf(editor) {
  return editor.getEditorState().read(() => $getRoot().getTextContent());
}

function editableWiki() {
  return screen.getByTestId('component-detail-panel').element().querySelector('[contenteditable="true"]');
}

async function appendParagraph(text) {
  const element = editableWiki();
  element.focus();
  const range = window.document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  await userEvent.keyboard('{Enter}');
  await userEvent.keyboard(text);
}

const captureDocument = (value) => { document = value; };

describeFeature(feature, ({ AfterEachScenario, Scenario }) => {
  AfterEachScenario(async () => {
    await cleanup();
    errors?.mockRestore();
    warnings?.mockRestore();
    document = null;
    for (const state of plainEditors) state.dispose();
    plainEditors = [];
    plainPair = null;
    recursive = null;
  });

  Scenario('Append several paragraphs without a collaboration update cascade', ({ Given, When, Then, And }) => {
    Given('an isolated wiki with saved starting text and no wiki links', async () => {
      errors = vi.spyOn(console, 'error');
      warnings = vi.spyOn(console, 'warn');
      screen = await render(<GraphWorkspace initialWiki={'## Shared article\n\nSaved starting text.'} onDocumentReady={captureDocument} />);
      await expect.element(screen.getByRole('heading', { name: 'Shared article', level: 2 })).toBeVisible();
      await expect.element(screen.getByText('Saved starting text.', { exact: true })).toBeVisible();
    });
    When('I append three ordinary paragraphs through the real wiki editor', async () => {
      for (const note of NOTES) await appendParagraph(note);
    });
    Then('the editor and shared wiki retain the starting text and every appended paragraph', async () => {
      await expect.poll(() => editableWiki().textContent).toContain('Saved starting text.');
      for (const note of NOTES) {
        await expect.poll(() => editableWiki().textContent).toContain(note);
        expect(document.getXmlElement('wiki-root-entity-a').toString()).toContain(note);
      }
    });
    And('no Lexical collaboration error was reported during writing', () => {
      expect(errors.mock.calls.filter(([message]) => String(message).includes('Lexical collaboration error:'))).toEqual([]);
      expect(warnings.mock.calls).toEqual([]);
    });
  });

  Scenario('Independent remote updates do not accumulate into a collaboration cascade', ({ Given, When, Then, And }) => {
    Given('two plain Lexical V2 editors use separate shared documents without application plugins', async () => {
      const writer = plainBinding('plain-writer');
      const reader = plainBinding('plain-reader');
      writer.editor.update(() => {
        $getRoot().append($createParagraphNode().append($createTextNode('Starting text. ')));
      }, { discrete: true });
      await inMessageTask(() => transfer(writer, reader));
      await inMessageTask(() => transfer(reader, writer));
      expect(textOf(reader.editor)).toBe('Starting text. ');
      plainPair = { writer, reader };
    });
    When('one editor sends more than two hundred ordinary character changes to the other', async () => {
      const { writer, reader } = plainPair;
      for (const character of REMOTE_TEXT) {
        writer.editor.update(() => {
          const text = $getRoot().getFirstDescendant();
          text.setTextContent(text.getTextContent() + character);
        }, { discrete: true });
        await inMessageTask(() => transfer(writer, reader));
        await inMessageTask(() => transfer(reader, writer));
      }
    });
    Then('both editors and shared documents contain the complete remote text', () => {
      const { writer, reader } = plainPair;
      expect(textOf(writer.editor)).toBe(`Starting text. ${REMOTE_TEXT}`);
      expect(textOf(reader.editor)).toBe(`Starting text. ${REMOTE_TEXT}`);
      expect(writer.doc.getXmlElement(writer.rootName).toString()).toBe(reader.doc.getXmlElement(reader.rootName).toString());
      expect(Y.encodeStateVector(writer.doc)).toEqual(Y.encodeStateVector(reader.doc));
    });
    And('neither plain editor reports an update cascade', () => {
      expect(plainPair.writer.reported).toEqual([]);
      expect(plainPair.reader.reported).toEqual([]);
    });
  });

  Scenario('A genuinely recursive update listener remains bounded', ({ Given, When, Then }) => {
    Given('a plain editor has an update listener that always changes its text again', () => {
      recursive = plainEditor('genuine-recursion');
      recursive.editor.update(() => {
        $getRoot().append($createParagraphNode().append($createTextNode('Start')));
      }, { discrete: true });
      recursive.dispose = recursive.editor.registerUpdateListener(() => {
        recursive.editor.update(() => {
          const text = $getRoot().getFirstDescendant();
          text.setTextContent(`${text.getTextContent()}x`);
        }, { discrete: true });
      });
    });
    When('an edit starts that recursive listener', () => {
      recursive.editor.update(() => {
        $getRoot().getFirstDescendant().setTextContent('Changed');
      }, { discrete: true });
    });
    Then('the editor reports the endless update cascade instead of continuing forever', async () => {
      expect(recursive.reported).toHaveLength(1);
      expect(recursive.reported[0]).toMatch(/endlessly enqueueing more updates|Minified Lexical error #343/);
      const stoppedText = textOf(recursive.editor);
      expect(stoppedText).toMatch(/^Changedx+$/);
      await inMessageTask(() => {});
      await inMessageTask(() => {});
      expect(textOf(recursive.editor)).toBe(stoppedText);
      expect(recursive.reported).toHaveLength(1);
    });
  });
});
