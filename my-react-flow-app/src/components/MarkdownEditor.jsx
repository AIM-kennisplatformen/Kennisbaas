import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $convertFromMarkdownString, TRANSFORMERS, ORDERED_LIST, UNORDERED_LIST } from '@lexical/markdown';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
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
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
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
import { FloatingToolbarPlugin } from '../plugins/FloatingToolbarPlugin';
import { KeyboardShortcutPlugin } from '../plugins/KeyboardShortcutPlugin';
import { WikiLinkAutocompletePlugin } from '../plugins/WikiLinkAutocompletePlugin';
import { LinkEditPlugin } from '../plugins/LinkEditPlugin';
import { WikiLinkStatusPlugin } from '../plugins/WikiLinkStatusPlugin';
import { WikiInsertBridge } from '../plugins/UnmentionedRelationsPlugin';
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

      const rootString = typeof binding.root?.toString === 'function' ? binding.root.toString() : '';

      console.log('[WikiCollaborationBridge] hydrateEditor', {
        entityId,
        rootName,
        isSynced,
        alreadyHydrated: hasHydratedRef.current,
        bindingRootLength: typeof binding.root?._length === 'number'
          ? binding.root._length
          : (typeof binding.root?.length === 'number' ? binding.root.length : null),
        bindingRootStringLength: rootString.length,
        hasInitialEditorState: Boolean(initialEditorState),
      });

      if (binding.root._length > 0) {
        console.log('[WikiCollaborationBridge] hydrating from existing shared Yjs root', {
          entityId,
          rootName,
        });
        syncYjsStateToLexicalV2__EXPERIMENTAL(binding, provider);
      } else if (initialEditorState) {
        console.log('[WikiCollaborationBridge] bootstrapping from initial markdown', {
          entityId,
          rootName,
        });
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

// Reusable placeholder/loading message style for wiki editor states
function WikiEditorPlaceholder({ text }) {
  return (
    <div className="h-full flex items-start justify-center pointer-events-none px-8 pt-24">
      <p className="text-gray-400 text-sm italic text-center">
        {text}
      </p>
    </div>
  );
}

// Plugin that monitors editor content and shows a placeholder when
// the text content is whitespace-only (matching has_wiki server logic)
function WhitespaceAwarePlaceholder({ text = 'Enter wiki text...' }) {
  const [editor] = useLexicalComposerContext();
  const [showPlaceholder, setShowPlaceholder] = useState(true);

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const root = $getRoot();
        const textContent = root.getTextContent();
        setShowPlaceholder(textContent.trim().length === 0);
      });
    });
  }, [editor]);

  if (!showPlaceholder) return null;

  return (
    <div className="absolute inset-0 flex items-start justify-center pointer-events-none px-8 pt-24 z-[1]">
      <p className="text-gray-400 text-sm italic text-center">
        {text}
      </p>
    </div>
  );
}

// Create a theme factory that adjusts fonts based on unfinished state
// Using [font-family:inherit] to properly inherit from parent when unfinished
const createEditorTheme = (isUnfinished) => ({
  paragraph: `mb-2 text-[0.95rem] leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  heading: {
    h1: `text-3xl font-semibold mb-2 mt-8 ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
    h2: `text-2xl font-semibold mb-1 mt-7 ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
    h3: `text-xl font-semibold mb-1 mt-6 ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  },
  list: {
    ul: `list-disc ml-4 mb-2 text-[0.95rem] leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
    ol: `list-decimal ml-4 mb-2 text-[0.95rem] leading-[1.8] ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  },
  link: `text-blue-600 hover:underline ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  text: {
    bold: 'font-bold',
    italic: 'italic',
    code: 'bg-gray-100 px-1 py-0.5 rounded font-mono text-sm',
  },
  code: 'bg-gray-100 p-4 rounded font-mono text-sm block my-2',
});

// Combine transformers with wiki-link support (used for full markdown <-> editor
// conversion on load/save).
const TRANSFORMERS_WITH_WIKI = [...TRANSFORMERS, WIKI_LINK];

// Live markdown input shortcuts are intentionally limited to ordered/unordered
// lists and wiki links only (decision D-4) — headings, bold, etc. are NOT
// auto-formatted from markdown syntax while typing.
const WIKI_MARKDOWN_SHORTCUTS = [UNORDERED_LIST, ORDERED_LIST, WIKI_LINK];

function CollaborativeMarkdownEditor({
  entityId,
  markdown = '',
  onWikiLinkClick,
  onCreateConceptFromWiki,
  onRecreateRelation,
  entities = [],
  edges = [],
  wikiInsertApiRef,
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

    console.log('[CollaborativeMarkdownEditor] bootstrap start', {
      entityId: normalizedEntityId,
      rootName,
      rootExistsBeforeBootstrap: Boolean(ydoc.share.get(rootName)),
    });

    if (typeof getWikiXmlFragment === 'function') {
      getWikiXmlFragment(normalizedEntityId);
    }

    const rootBeforeGet = ydoc.share.get(rootName);
    const wikiRoot = ydoc.get(rootName, Y.XmlElement);
    const rootString = wikiRoot.toString();
    // Check if root has content: structural length > 0 AND non-empty string representation
    const rootHasContent = wikiRoot.length > 0 && rootString.trim() !== '';

    console.log('[CollaborativeMarkdownEditor] bootstrap root inspection', {
      entityId: normalizedEntityId,
      rootName,
      rootExistedBeforeGet: Boolean(rootBeforeGet),
      rootLength: wikiRoot.length,
      rootStringLength: rootString.length,
      rootHasContent,
    });

    if (rootHasContent) {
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
        console.log('[CollaborativeMarkdownEditor] bootstrap initial markdown resolved', {
          entityId: normalizedEntityId,
          rootName,
          markdownLength: (nextMarkdown ?? '').length,
          hasVisibleText: (nextMarkdown ?? '').trim().length > 0,
          preview: (nextMarkdown ?? '').slice(0, 80),
        });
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
      <WikiEditorPlaceholder text="Collaborative editing unavailable. Please check that the server is running and try again." />
    );
  }

  if (!isReady) {
    return (
      <WikiEditorPlaceholder text="Loading wiki text…" />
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
        {/* Non-flex wrapper keeps the contenteditable out of a flex context.
            Chrome warns about a contenteditable directly inside display:flex
            (ported from upgrade-lexical-to-0.45). */}
        <div className="relative flex-1 min-h-0">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                className="outline-none h-full overflow-auto pt-4 pb-52 px-8 prose max-w-none text-left leading-[1.8]"
                style={{
                  fontFamily: isUnfinished ? 'var(--font-handwritten)' : 'var(--font-serif)',
                  fontWeight: isUnfinished ? 300 : 'inherit'
                }}
                aria-placeholder="Enter wiki text..."
              />
            }
            placeholder={null}
            ErrorBoundary={LexicalErrorBoundary}
          />
          <WhitespaceAwarePlaceholder text="Enter wiki text..." />
        </div>
        <ListPlugin />
        <LinkPlugin />
        <MarkdownShortcutPlugin transformers={WIKI_MARKDOWN_SHORTCUTS} />
        <WikiLinkAutocompletePlugin entities={entities} onCreateConcept={onCreateConceptFromWiki} />
        <KeyboardShortcutPlugin />
        <FloatingToolbarPlugin />
        <LinkEditPlugin onWikiLinkClick={onWikiLinkClick} onRecreateRelation={onRecreateRelation} />
        <ClickableLinkPlugin />
        {onWikiLinkClick && <LinkClickPlugin onLinkClick={onWikiLinkClick} interceptWikiLinks={false} />}
        <WikiLinkColorPlugin entities={entities} />
        <WikiLinkStatusPlugin entities={entities} edges={edges} ccnId={normalizedEntityId} />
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
        <WikiInsertBridge apiRef={wikiInsertApiRef} />
      </div>
    </LexicalComposer>
  );
}

export function MarkdownEditor({
  entityId = null,
  onWikiLinkClick,
  onCreateConceptFromWiki,
  onRecreateRelation,
  entities = [],
  edges = [],
  wikiInsertApiRef,
  isUnfinished = false,
}) {
  const yjsContext = useOptionalYjsContext();
  const normalizedEntityId = normalizeEntityId(entityId);
  const hasCollaboration = Boolean(
    normalizedEntityId &&
    yjsContext?.provider &&
    yjsContext?.ydoc
  );

  if (!hasCollaboration) {
    return (
      <WikiEditorPlaceholder text="Collaborative editing unavailable. Please check that the server is running and try again." />
    );
  }

  return (
    <CollaborativeMarkdownEditor
      entityId={normalizedEntityId}
      onWikiLinkClick={onWikiLinkClick}
      onCreateConceptFromWiki={onCreateConceptFromWiki}
      onRecreateRelation={onRecreateRelation}
      entities={entities}
      edges={edges}
      wikiInsertApiRef={wikiInsertApiRef}
      isUnfinished={isUnfinished}
    />
  );
}
