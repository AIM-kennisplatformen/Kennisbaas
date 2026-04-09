import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $convertFromMarkdownString, $convertToMarkdownString, TRANSFORMERS } from '@lexical/markdown';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListItemNode, ListNode } from '@lexical/list';
import { CodeNode } from '@lexical/code';
import { LinkNode, $isLinkNode } from '@lexical/link';
import {
  $getNearestNodeFromDOMNode,
  $getRoot,
  BLUR_COMMAND,
  COMMAND_PRIORITY_EDITOR,
  FOCUS_COMMAND,
  SKIP_COLLAB_TAG,
} from 'lexical';
import { ClickableLinkPlugin } from '@lexical/react/LexicalClickableLinkPlugin';
import {
  createBindingV2__EXPERIMENTAL,
  syncCursorPositions,
  syncLexicalUpdateToYjsV2__EXPERIMENTAL,
  syncYjsChangesToLexicalV2__EXPERIMENTAL,
  syncYjsStateToLexicalV2__EXPERIMENTAL,
} from '@lexical/yjs';
import { useYjs } from '../contexts/YjsContext';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { WIKI_LINK } from '../transformers/WikiLinkTransformer';
import { WikiLinkColorPlugin } from '../plugins/WikiLinkColorPlugin';
import { WikiLinkHoverPlugin } from '../plugins/WikiLinkHoverPlugin';
import * as Y from 'yjs';

const EDITOR_NODES = [
  HeadingNode,
  ListNode,
  ListItemNode,
  QuoteNode,
  CodeNode,
  LinkNode,
  WikiLinkNode,
];

function useOptionalYjsContext() {
  try {
    return useYjs();
  } catch {
    return null;
  }
}

function normalizeEntityId(entityId) {
  if (entityId === null || entityId === undefined || entityId === '') {
    return null;
  }

  return String(entityId);
}

function getWikiRootDocKey(entityId) {
  return `wiki-root-${String(entityId)}`;
}

const DEFAULT_COLLABORATOR_NAME = 'Anonymous';
const DEFAULT_COLLABORATOR_COLOR = '#64748b';

function replaceEditorContentFromMarkdown(markdown, transformers) {
  const root = $getRoot();
  root.clear();

  if (markdown) {
    $convertFromMarkdownString(markdown, transformers);
  }
}

// Plugin to initialize editor state from markdown
function InitializeMarkdownPlugin({ markdown, transformers }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    editor.update(() => {
      replaceEditorContentFromMarkdown(markdown, transformers);
    });
  }, [editor, markdown, transformers]);

  return null;
}

function setCollaborativeAwarenessState(
  provider,
  name,
  color,
  awarenessData = {},
  focusing = false,
  clearSelection = false,
) {
  const awareness = provider?.awareness;

  if (!awareness) {
    return;
  }

  const previousState = awareness.getLocalState() ?? {};
  const previousUser = previousState.user && typeof previousState.user === 'object'
    ? previousState.user
    : {};
  const previousAwarenessData = previousState.awarenessData && typeof previousState.awarenessData === 'object'
    ? previousState.awarenessData
    : {};
  const nextAwarenessData = {
    ...previousAwarenessData,
    ...awarenessData,
  };
  const previousAwarenessKeys = Object.keys(previousAwarenessData);
  const nextAwarenessKeys = Object.keys(nextAwarenessData);
  const hasSameAwarenessData = previousAwarenessKeys.length === nextAwarenessKeys.length
    && nextAwarenessKeys.every((key) => previousAwarenessData[key] === nextAwarenessData[key]);
  const nextAnchorPos = clearSelection ? null : (previousState.anchorPos ?? null);
  const nextFocusPos = clearSelection ? null : (previousState.focusPos ?? null);

  if (
    previousUser.name === name
    && previousUser.color === color
    && previousState.name === name
    && previousState.color === color
    && previousState.focusing === focusing
    && previousState.anchorPos === nextAnchorPos
    && previousState.focusPos === nextFocusPos
    && hasSameAwarenessData
  ) {
    return;
  }

  awareness.setLocalState({
    ...previousState,
    user: {
      ...previousUser,
      name,
      color,
    },
    name,
    color,
    focusing,
    anchorPos: nextAnchorPos,
    focusPos: nextFocusPos,
    awarenessData: nextAwarenessData,
  });
}

function CollaborationCursorLayer({ binding }) {
  const setCursorContainerRef = useCallback((element) => {
    binding.cursorsContainer = element;
  }, [binding]);

  return <div ref={setCursorContainerRef} className="collaboration-cursors-layer" aria-hidden="true" />;
}

function useWikiCollaborationV2(editor, id, doc, provider, rootName, options = {}) {
  const {
    username = DEFAULT_COLLABORATOR_NAME,
    cursorColor = DEFAULT_COLLABORATOR_COLOR,
    awarenessData = {},
  } = options;
  const yjsDocMapRef = useRef(new Map());

  const binding = useMemo(
    () => createBindingV2__EXPERIMENTAL(editor, id, doc, yjsDocMapRef.current, { rootName }),
    [doc, editor, id, rootName],
  );

  useEffect(() => {
    const docMap = yjsDocMapRef.current;
    docMap.set(id, doc);

    return () => {
      docMap.delete(id);
    };
  }, [doc, id]);

  useEffect(() => {
    setCollaborativeAwarenessState(provider, username, cursorColor, awarenessData, false, true);
  }, [awarenessData, cursorColor, provider, username]);

  useEffect(() => {
    if (!provider?.awareness) {
      return undefined;
    }

    const handleYjsTreeChanges = (events, transaction) => {
      if (transaction.origin === binding) {
        return;
      }

      const isFromUndoManager = transaction.origin instanceof Y.UndoManager;

      syncYjsChangesToLexicalV2__EXPERIMENTAL(
        binding,
        provider,
        events,
        transaction,
        isFromUndoManager,
      );
    };

    const removeUpdateListener = editor.registerUpdateListener(({
      prevEditorState,
      editorState,
      dirtyElements,
      normalizedNodes,
      tags,
    }) => {
      if (tags.has(SKIP_COLLAB_TAG)) {
        return;
      }

      syncLexicalUpdateToYjsV2__EXPERIMENTAL(
        binding,
        provider,
        prevEditorState,
        editorState,
        dirtyElements,
        normalizedNodes,
        tags,
      );
    });

    const handleAwarenessUpdate = () => {
      syncCursorPositions(binding, provider);
    };

    binding.root.observeDeep(handleYjsTreeChanges);
    provider.awareness.on('update', handleAwarenessUpdate);

    return () => {
      binding.root.unobserveDeep(handleYjsTreeChanges);
      provider.awareness.off('update', handleAwarenessUpdate);
      removeUpdateListener();
    };
  }, [binding, editor, provider]);

  useEffect(() => {
    if (!provider) {
      return undefined;
    }

    const unregisterFocus = editor.registerCommand(
      FOCUS_COMMAND,
      () => {
        setCollaborativeAwarenessState(provider, username, cursorColor, awarenessData, true, false);
        return false;
      },
      COMMAND_PRIORITY_EDITOR,
    );

    const unregisterBlur = editor.registerCommand(
      BLUR_COMMAND,
      () => {
        setCollaborativeAwarenessState(provider, username, cursorColor, awarenessData, false, true);
        return false;
      },
      COMMAND_PRIORITY_EDITOR,
    );

    return () => {
      unregisterFocus();
      unregisterBlur();
      setCollaborativeAwarenessState(provider, username, cursorColor, awarenessData, false, true);
    };
  }, [awarenessData, cursorColor, editor, provider, username]);

  return binding;
}

function WikiCollaborationBridge({
  entityId,
  ydoc,
  provider,
  rootName,
  initialEditorState,
  username,
  cursorColor,
}) {
  const [editor] = useLexicalComposerContext();
  const collaborationAwarenessData = useMemo(() => ({ entityId }), [entityId]);
  const binding = useWikiCollaborationV2(editor, entityId, ydoc, provider, rootName, {
    username,
    cursorColor,
    awarenessData: collaborationAwarenessData,
  });
  const hasHydratedRef = useRef(false);

  useEffect(() => {
    if (!provider) {
      return undefined;
    }

    const hydrateEditor = (isSynced = provider.synced === true) => {
      if (!isSynced || hasHydratedRef.current) {
        return;
      }

      if (binding.root._length > 0) {
        syncYjsStateToLexicalV2__EXPERIMENTAL(binding, provider);
      } else if (initialEditorState) {
        editor.update(() => {
          initialEditorState();
        }, { tag: 'wiki-collaboration-bootstrap' });
      }

      syncCursorPositions(binding, provider);
      hasHydratedRef.current = true;
    };

    hydrateEditor(provider.synced === true);

    const handleSynced = ({ state }) => {
      hydrateEditor(state === true);
    };

    provider.on('synced', handleSynced);

    return () => {
      provider.off('synced', handleSynced);
    };
  }, [binding, editor, initialEditorState, provider]);

  return <CollaborationCursorLayer binding={binding} />;
}

// Plugin to handle changes and convert back to markdown
function OnChangeMarkdownPlugin({ onChange, transformers, ignoredTags = [] }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState, tags }) => {
      if (ignoredTags.some((tag) => tags?.has(tag))) {
        return;
      }

      editorState.read(() => {
        const markdown = $convertToMarkdownString(transformers);
        onChange?.(markdown);
      });
    });
  }, [editor, ignoredTags, onChange, transformers]);

  return null;
}

function RemoteMarkdownSyncPlugin({
  wikisMap,
  storageKey,
  transformers,
  isLocalWriteRef,
  lastSyncedMarkdownRef,
}) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!wikisMap || !storageKey) {
      return undefined;
    }

    const handleWikiMapChange = (event) => {
      if (!event.keysChanged.has(storageKey)) {
        return;
      }

      const nextValue = wikisMap.get(storageKey);
      const nextMarkdown = typeof nextValue === 'string' ? nextValue : '';

      if (isLocalWriteRef.current) {
        isLocalWriteRef.current = false;
        lastSyncedMarkdownRef.current = nextMarkdown;
        return;
      }

      if (nextMarkdown === lastSyncedMarkdownRef.current) {
        return;
      }

      lastSyncedMarkdownRef.current = nextMarkdown;
      editor.update(() => {
        replaceEditorContentFromMarkdown(nextMarkdown, transformers);
      }, { tag: 'remote-sync' });
    };

    wikisMap.observe(handleWikiMapChange);

    return () => {
      wikisMap.unobserve(handleWikiMapChange);
    };
  }, [editor, isLocalWriteRef, lastSyncedMarkdownRef, storageKey, transformers, wikisMap]);

  return null;
}

// Plugin to handle link clicks
function LinkClickPlugin({ onLinkClick, interceptWikiLinks = true }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!onLinkClick) return;

    const handleClick = (event) => {
      let target = event.target instanceof Element ? event.target : event.target?.parentElement;

      if (!target) {
        return;
      }
      
      // Check for both <a> tags and wiki-link spans
      // Also check parent elements since WikiLinkNode is now an ElementNode
      // and the click might be on the child TextNode's span
      let isLink = target.tagName === 'A';
      let isWikiLink = interceptWikiLinks && (target.classList.contains('wiki-link') || target.hasAttribute('data-wiki-target'));
      
      // If not found, check parent element (for ElementNode children)
      if (!isLink && !isWikiLink && target.parentElement) {
        const parent = target.parentElement;
        isLink = parent.tagName === 'A';
        isWikiLink = interceptWikiLinks && (parent.classList.contains('wiki-link') || parent.hasAttribute('data-wiki-target'));
        if (isLink || isWikiLink) {
          target = parent;
        }
      }
      
      if (isLink || isWikiLink) {
        event.preventDefault();
        
        editor.read(() => {
          let node = $getNearestNodeFromDOMNode(target);
          
          // If we got a TextNode, check if its parent is a WikiLinkNode
          if (node && !$isWikiLinkNode(node) && !$isLinkNode(node)) {
            const parent = node.getParent();
            if (parent && $isWikiLinkNode(parent)) {
              node = parent;
            }
          }
          
          if ($isWikiLinkNode(node)) {
            // For wiki-links, use the target property
            const linkTarget = node.getTarget();
            onLinkClick(linkTarget);
          } else if ($isLinkNode(node)) {
            // For regular links, use URL or text
            const url = node.getURL();
            const text = node.getTextContent();
            const linkTarget = url || text;
            onLinkClick(linkTarget);
          }
        });
      }
    };

    const editorElement = editor.getRootElement();
    if (editorElement) {
      editorElement.addEventListener('click', handleClick);
      return () => editorElement.removeEventListener('click', handleClick);
    }
  }, [editor, interceptWikiLinks, onLinkClick]);

  return null;
}

// Create a theme factory that adjusts fonts based on unfinished state
// Using [font-family:inherit] to properly inherit from parent when unfinished
const createEditorTheme = (isUnfinished) => ({
  paragraph: `mb-2 leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  heading: {
    h1: `text-3xl font-bold mb-4 mt-6 ${isUnfinished ? '[font-family:inherit]' : 'font-sans'}`,
    h2: `text-2xl font-bold mb-3 mt-5 ${isUnfinished ? '[font-family:inherit]' : 'font-sans'}`,
    h3: `text-xl font-bold mb-2 mt-4 ${isUnfinished ? '[font-family:inherit]' : 'font-sans'}`,
  },
  list: {
    ul: `list-disc ml-4 mb-2 leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
    ol: `list-decimal ml-4 mb-2 leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  },
  link: `text-blue-600 hover:underline ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  text: {
    bold: 'font-bold',
    italic: 'italic',
    code: 'bg-gray-100 px-1 py-0.5 rounded font-mono text-sm',
  },
  code: 'bg-gray-100 p-4 rounded font-mono text-sm block my-2',
});

// Combine transformers with wiki-link support
const TRANSFORMERS_WITH_WIKI = [...TRANSFORMERS, WIKI_LINK];

function LegacyMarkdownEditor({ markdown = '', onChange, onLinkClick, entities = [], isUnfinished = false }) {
  const editorTheme = createEditorTheme(isUnfinished);

  const initialConfig = {
    namespace: 'MarkdownEditor',
    theme: editorTheme,
    onError: (error) => {
      console.error('Lexical error:', error);
    },
    nodes: EDITOR_NODES,
    editorState: null, // Will be set by InitializeMarkdownPlugin
    editable: !onLinkClick, // Make read-only when we have link click handler
  };

  return (
    <LexicalComposer key={isUnfinished ? 'unfinished' : 'finished'} initialConfig={initialConfig}>
      <div className="relative h-full flex flex-col">
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              className="outline-none h-full overflow-auto p-4 prose max-w-none text-left leading-[1.8]"
              style={{
                fontFamily: isUnfinished ? 'var(--font-handwritten)' : 'var(--font-serif)',
                fontWeight: isUnfinished ? 300 : 'inherit'
              }}
              aria-placeholder="Enter markdown text..."
            />
          }
          placeholder={
            <div className="absolute top-4 left-4 text-gray-400 pointer-events-none">
              Enter markdown text...
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        <HistoryPlugin />
        <MarkdownShortcutPlugin transformers={TRANSFORMERS_WITH_WIKI} />
        <InitializeMarkdownPlugin markdown={markdown} transformers={TRANSFORMERS_WITH_WIKI} />
        {onChange && <OnChangeMarkdownPlugin onChange={onChange} transformers={TRANSFORMERS_WITH_WIKI} />}
        <ClickableLinkPlugin />
        {onLinkClick && <LinkClickPlugin onLinkClick={onLinkClick} />}
        <WikiLinkColorPlugin entities={entities} />
      </div>
    </LexicalComposer>
  );
}

function CollaborativeMarkdownEditor({
  entityId,
  markdown = '',
  onWikiLinkClick,
  entities = [],
  isUnfinished = false,
}) {
  const yjsContext = useOptionalYjsContext();
  const normalizedEntityId = normalizeEntityId(entityId);
  const provider = yjsContext?.provider ?? null;
  const awareness = yjsContext?.awareness ?? provider?.awareness ?? null;
  const ydoc = yjsContext?.ydoc ?? null;
  const getInitialMarkdown = yjsContext?.getInitialMarkdown;
  const getWikiXmlFragment = yjsContext?.getWikiXmlFragment;
  const editorTheme = useMemo(() => createEditorTheme(isUnfinished), [isUnfinished]);
  const rootName = useMemo(
    () => (normalizedEntityId ? getWikiRootDocKey(normalizedEntityId) : null),
    [normalizedEntityId],
  );
  const [initialMarkdown, setInitialMarkdown] = useState(markdown ?? '');
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    if (!normalizedEntityId || !ydoc || !rootName) {
      setIsReady(false);
      return undefined;
    }

    setIsReady(false);

    if (typeof getWikiXmlFragment === 'function') {
      getWikiXmlFragment(normalizedEntityId);
    }

    const wikiRoot = ydoc.get(rootName, Y.XmlElement);
    if (wikiRoot._length > 0) {
      setInitialMarkdown('');
      setIsReady(true);
      return undefined;
    }

    const resolveInitialMarkdown = async () => {
      let nextMarkdown = markdown ?? '';

      if (!nextMarkdown && typeof getInitialMarkdown === 'function') {
        try {
          nextMarkdown = await getInitialMarkdown(normalizedEntityId, entities);
        } catch (error) {
          console.warn('Failed to load initial markdown for collaborative wiki editor', {
            entityId: normalizedEntityId,
            error,
          });
          nextMarkdown = '';
        }
      }

      if (!cancelled) {
        setInitialMarkdown(nextMarkdown ?? '');
        setIsReady(true);
      }
    };

    void resolveInitialMarkdown();

    return () => {
      cancelled = true;
    };
  }, [entities, getInitialMarkdown, getWikiXmlFragment, markdown, normalizedEntityId, rootName, ydoc]);

  const seedInitialEditorState = useCallback(() => {
    replaceEditorContentFromMarkdown(initialMarkdown, TRANSFORMERS_WITH_WIKI);
  }, [initialMarkdown]);

  if (!normalizedEntityId || !ydoc || !provider || !rootName) {
    return (
      <LegacyMarkdownEditor
        markdown={markdown}
        onLinkClick={onWikiLinkClick}
        entities={entities}
        isUnfinished={isUnfinished}
      />
    );
  }

  if (!isReady) {
    return (
      <div className="h-full overflow-auto p-4 text-sm italic text-gray-500">
        Loading collaborative wiki content...
      </div>
    );
  }

  const localState = awareness?.getLocalState?.();
  const localUserName = localState?.user?.name ?? localState?.name ?? DEFAULT_COLLABORATOR_NAME;
  const localUserColor = localState?.user?.color ?? localState?.color ?? DEFAULT_COLLABORATOR_COLOR;

  const initialConfig = {
    namespace: 'MarkdownEditorCollaboration',
    theme: editorTheme,
    onError: (error) => {
      console.error('Lexical collaboration error:', error);
    },
    nodes: EDITOR_NODES,
    editorState: null,
    editable: true,
  };

  return (
    <LexicalComposer key={normalizedEntityId} initialConfig={initialConfig}>
      <div className="relative h-full flex flex-col">
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              className="outline-none h-full overflow-auto p-4 prose max-w-none text-left leading-[1.8]"
              style={{
                fontFamily: isUnfinished ? 'var(--font-handwritten)' : 'var(--font-serif)',
                fontWeight: isUnfinished ? 300 : 'inherit'
              }}
              aria-placeholder="Enter markdown text..."
            />
          }
          placeholder={
            <div className="absolute top-4 left-4 text-gray-400 pointer-events-none">
              Enter markdown text...
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        <ClickableLinkPlugin />
        {onWikiLinkClick && <LinkClickPlugin onLinkClick={onWikiLinkClick} interceptWikiLinks={false} />}
        <WikiLinkColorPlugin entities={entities} />
        {onWikiLinkClick && <WikiLinkHoverPlugin onWikiLinkClick={onWikiLinkClick} />}
        <WikiCollaborationBridge
          entityId={normalizedEntityId}
          ydoc={ydoc}
          provider={provider}
          rootName={rootName}
          initialEditorState={seedInitialEditorState}
          username={localUserName}
          cursorColor={localUserColor}
        />
      </div>
    </LexicalComposer>
  );
}

export function MarkdownEditor({
  entityId = null,
  markdown = '',
  onChange,
  onLinkClick,
  onWikiLinkClick,
  entities = [],
  isUnfinished = false,
}) {
  const yjsContext = useOptionalYjsContext();
  const normalizedEntityId = normalizeEntityId(entityId);
  const resolvedLinkClickHandler = onWikiLinkClick ?? onLinkClick;
  const shouldUseCollaborativeMode = Boolean(
    normalizedEntityId &&
    yjsContext?.provider &&
    yjsContext?.ydoc
  );

  if (shouldUseCollaborativeMode) {
    return (
      <CollaborativeMarkdownEditor
        entityId={normalizedEntityId}
        markdown={markdown}
        onChange={onChange}
        onWikiLinkClick={resolvedLinkClickHandler}
        entities={entities}
        isUnfinished={isUnfinished}
      />
    );
  }

  return (
    <LegacyMarkdownEditor
      markdown={markdown}
      onChange={onChange}
      onLinkClick={resolvedLinkClickHandler}
      entities={entities}
      isUnfinished={isUnfinished}
    />
  );
}
