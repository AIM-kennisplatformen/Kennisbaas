import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $convertFromMarkdownString, ORDERED_LIST, TRANSFORMERS, UNORDERED_LIST } from '@lexical/markdown';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListItemNode, ListNode } from '@lexical/list';
import { CodeNode } from '@lexical/code';
import { LinkNode, $isLinkNode } from '@lexical/link';
import {
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  BLUR_COMMAND,
  COMMAND_PRIORITY_EDITOR,
  FOCUS_COMMAND,
  HISTORY_MERGE_TAG,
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
import { KeyboardShortcutPlugin } from '../plugins/KeyboardShortcutPlugin';
import { FloatingToolbarPlugin } from '../plugins/FloatingToolbarPlugin';
import { WikiLinkColorPlugin } from '../plugins/WikiLinkColorPlugin';
import { WikiLinkHoverPlugin } from '../plugins/WikiLinkHoverPlugin';
import { WikiLinkAutocompletePlugin } from '../plugins/WikiLinkAutocompletePlugin';
import { LinkEditPlugin } from '../plugins/LinkEditPlugin';
import { WikiYjsHistoryPlugin } from '../plugins/WikiYjsHistoryPlugin';
import { mergeIntoPreviousStep } from '../yjs/wikiHistory';
import { WikiLinkStatusPlugin } from '../plugins/WikiLinkStatusPlugin';
import { UnmentionedRelations } from './UnmentionedRelations';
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

function CollaborationCursorLayer({ binding, entityId, provider }) {
  const setCursorContainerRef = useCallback((element) => {
    binding.cursorsContainer = element;
  }, [binding]);

  const layerRef = useRef(null);
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;
    const annotate = () => {
      const clientIdsByName = new Map();
      for (const [clientId, state] of provider?.awareness?.getStates?.() ?? []) {
        if (state?.user?.name) clientIdsByName.set(state.user.name, String(clientId));
      }
      for (const label of layer.querySelectorAll('span')) {
        if (label.querySelector('span')) continue;
        const clientId = clientIdsByName.get((label.textContent ?? '').trim());
        if (!clientId) continue;
        label.dataset.remoteUserLabel = 'true';
        const decoration = label.parentElement?.parentElement ?? label;
        for (const element of [label, decoration]) {
          element.dataset.remoteClientId = clientId;
          element.dataset.entityId = entityId;
        }
      }
    };
    const observer = new MutationObserver(annotate);
    observer.observe(layer, { childList: true, subtree: true, characterData: true });
    annotate();
    return () => observer.disconnect();
  }, [entityId, provider]);

  return (
    <div
      ref={(element) => {
        layerRef.current = element;
        setCursorContainerRef(element);
      }}
      className="collaboration-cursors-layer"
      data-entity-id={entityId}
      aria-hidden="true"
    />
  );
}

function useWikiCollaborationV2(editor, id, doc, provider, rootName, options = {}) {
  const {
    username = DEFAULT_COLLABORATOR_NAME,
    cursorColor = DEFAULT_COLLABORATOR_COLOR,
    awarenessData = {},
    undoManagerRef = null,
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
      dirtyLeaves,
      normalizedNodes,
      tags,
    }) => {
      if (tags.has(SKIP_COLLAB_TAG)) {
        return;
      }

      const sync = () => syncLexicalUpdateToYjsV2__EXPERIMENTAL(
        binding,
        provider,
        prevEditorState,
        editorState,
        dirtyElements,
        dirtyLeaves,
        normalizedNodes,
        tags,
      );
      const write = tags.has('wiki-collaboration-bootstrap')
        ? () => doc.transact(sync, 'typedb:hydrate')
        : sync;
      // An update tagged history-merge (a link replacing a typed `[[`) completes
      // the previous step. The write is synchronous, so the history manager sees
      // it, and only it, with the widened capture window.
      const undoManager = undoManagerRef?.current;
      if (undoManager && tags.has(HISTORY_MERGE_TAG)) mergeIntoPreviousStep(undoManager, write);
      else write();
    });

    const handleAwarenessUpdate = () => {
      syncCursorPositions(binding, provider);
    };

    binding.root.observeDeep(handleYjsTreeChanges);
    provider.awareness.on('update', handleAwarenessUpdate);

    return () => {
      // Publish any queued local editor update before detaching collaboration.
      editor.update(() => {}, { discrete: true });
      binding.root.unobserveDeep(handleYjsTreeChanges);
      provider.awareness.off('update', handleAwarenessUpdate);
      removeUpdateListener();
    };
  }, [binding, doc, editor, provider, undoManagerRef]);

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
  // Written by the history plugin, read when Lexical updates are written to
  // Yjs: a ref, so neither depends on which effect runs first.
  const undoManagerRef = useRef(null);
  const binding = useWikiCollaborationV2(editor, entityId, ydoc, provider, rootName, {
    username,
    cursorColor,
    awarenessData: collaborationAwarenessData,
    undoManagerRef,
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
  }, [binding, editor, entityId, initialEditorState, provider, rootName]);

  return (
    <>
      <WikiYjsHistoryPlugin binding={binding} undoManagerRef={undoManagerRef} />
      <CollaborationCursorLayer binding={binding} entityId={entityId} provider={provider} />
    </>
  );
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
      
      // Only wiki links are routed through graph navigation. Plain external
      // <a> links are handled by the LinkEditPlugin popover (Open button).
      let isWikiLink = interceptWikiLinks && (target.classList.contains('wiki-link') || target.hasAttribute('data-wiki-target'));
      
      // If not found, check parent element (for ElementNode children)
      if (!isWikiLink && target.parentElement) {
        const parent = target.parentElement;
        isWikiLink = interceptWikiLinks && (parent.classList.contains('wiki-link') || parent.hasAttribute('data-wiki-target'));
        if (isWikiLink) {
          target = parent;
        }
      }
      
      if (isWikiLink) {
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
            // For wiki-links, pass both the stable UUID (rename-safe) and the
            // title fallback so navigation prefers the UUID when present.
            onLinkClick({
              targetId: node.getTargetId(),
              target: node.getTarget(),
            });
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
        // Strip zero-width chars (esp. U+200B, seeded by the wiki templates to
        // create empty paragraphs) before deciding emptiness — trim() does NOT
        // remove them, so a template-only doc would otherwise hide the
        // placeholder. Matches normalizeWikiText / server markdownHasVisibleText.
        const visible = textContent.replace(/[\u200B\u200C\u200D\uFEFF]/g, '').trim();
        setShowPlaceholder(visible.length === 0);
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

function ExternalLinkSafetyPlugin() {
  const [editor] = useLexicalComposerContext();

  // Yjs hydration and remote updates skip node transforms. Apply this DOM-only
  // policy after each link is reconciled, without changing its serialized state.
  useEffect(() => editor.registerMutationListener(LinkNode, (mutations) => {
    editor.getEditorState().read(() => {
      for (const [key, mutation] of mutations) {
        if (mutation === 'destroyed') continue;
        const node = $getNodeByKey(key);
        const anchor = editor.getElementByKey(key);
        if (!$isLinkNode(node) || !(anchor instanceof HTMLAnchorElement)) continue;

        const isWebLink = /^https?:\/\//i.test(node.getURL());
        const target = isWebLink ? '_blank' : node.getTarget();
        const rel = isWebLink ? 'noopener noreferrer' : node.getRel();
        if (target) anchor.setAttribute('target', target);
        else anchor.removeAttribute('target');
        if (rel) anchor.setAttribute('rel', rel);
        else anchor.removeAttribute('rel');
      }
    });
  }, { skipInitialization: false }), [editor]);

  return null;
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
  quote: `my-4 mx-12 text-[0.9rem] leading-[1.4]  text-slate-700 ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  link: `text-blue-600 hover:underline ${isUnfinished ? '[font-family:inherit]' : 'font-serif'}`,
  text: {
    bold: 'font-bold',
    italic: 'italic',
    code: 'bg-gray-100 px-1 py-0.5 rounded font-mono text-sm',
  },
  code: 'bg-gray-100 p-4 rounded font-mono text-sm block my-2',
});

// Import persisted markdown with the full supported document grammar, but keep
// live typing shortcuts intentionally narrow per Phase 1 (lists + wiki links).
const IMPORT_TRANSFORMERS_WITH_WIKI = [...TRANSFORMERS, WIKI_LINK];
const MARKDOWN_SHORTCUT_TRANSFORMERS = [UNORDERED_LIST, ORDERED_LIST, WIKI_LINK];

function EditingBoundaryPlugin({ editingState, editBlockAt }) {
  const [editor] = useLexicalComposerContext();
  const compositionStartedAtRef = useRef(null);
  const editingStateRef = useRef(editingState);
  const editBlockAtRef = useRef(editBlockAt);
  editingStateRef.current = editingState;
  editBlockAtRef.current = editBlockAt;

  useEffect(() => editor.registerRootListener((root, previousRoot) => {
    const onCompositionStart = (event) => {
      if (editingStateRef.current === 'blocked') {
        event.preventDefault();
        editor.setEditable(false);
        return;
      }
      compositionStartedAtRef.current = Date.now();
    };
    const onCompositionEnd = () => {
      compositionStartedAtRef.current = null;
      if (editingStateRef.current === 'blocked') editor.setEditable(false);
    };
    previousRoot?.removeEventListener('compositionstart', onCompositionStart);
    previousRoot?.removeEventListener('compositionend', onCompositionEnd);
    root?.addEventListener('compositionstart', onCompositionStart);
    root?.addEventListener('compositionend', onCompositionEnd);
  }), [editor]);

  useEffect(() => {
    if (editingState !== 'blocked') {
      editor.setEditable(true);
      return;
    }
    const compositionStartedAt = compositionStartedAtRef.current;
    if (
      compositionStartedAt !== null
      && Number.isFinite(editBlockAt)
      && compositionStartedAt < editBlockAt
    ) {
      return;
    }
    editor.setEditable(false);
  }, [editBlockAt, editingState, editor]);

  return null;
}

function CollaborativeMarkdownEditor({
  entityId,
  markdown = '',
  onWikiLinkClick,
  onCreateEntityFromWiki,
  onEnsureRelationFromWiki,
  entities = [],
  edges = [],
  visibleEntityIds = null,
  onCreateEdge,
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
  const [isFloatingToolbarOpen, setIsFloatingToolbarOpen] = useState(false);
  const selectedEntityType = useMemo(
    () => entities.find(
      (entity) => String(entity?.concept_uuid ?? '') === normalizedEntityId,
    )?.type_name ?? null,
    [entities, normalizedEntityId],
  );
  // Unrelated graph entity updates drive link status, colour and unmentioned
  // relations without restarting this document's asynchronous wiki bootstrap.
  // The selected type primitive remains an effect dependency below so a type
  // change cancels an in-flight blank-wiki template lookup and starts it again.
  const entitiesRef = useRef(entities);
  entitiesRef.current = entities;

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
          nextMarkdown = await getInitialMarkdown(normalizedEntityId, entitiesRef.current);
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
  }, [getInitialMarkdown, getWikiXmlFragment, markdown, normalizedEntityId, rootName, selectedEntityType, ydoc]);

  const seedInitialEditorState = useCallback(() => {
    replaceEditorContentFromMarkdown(initialMarkdown, IMPORT_TRANSFORMERS_WITH_WIKI);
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
            Chrome warns about contenteditable directly inside display:flex.
            The wrapper owns the scroll so the unmentioned list scrolls with the
            wiki content and sits at the end of the page (Phase 7). */}
        <div className="relative flex-1 min-h-0 overflow-auto pb-52">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                className="outline-none min-h-full pt-4 px-8 prose max-w-none text-left leading-[1.8]"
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
          {/* Unmentioned relations ("Overige relaties") render at the end of the
              wiki page, inside the composer so they can scan WikiLinkNodes and
              insert links at the caret (Phase 7). */}
          <UnmentionedRelations
            entities={entities}
            edges={edges}
            visibleEntityIds={visibleEntityIds}
            ccnId={normalizedEntityId}
            onWikiLinkClick={onWikiLinkClick}
          />
        </div>
        <ClickableLinkPlugin disabled />
        <ExternalLinkSafetyPlugin />
        <EditingBoundaryPlugin
          editingState={yjsContext?.editingState ?? 'enabled'}
          editBlockAt={yjsContext?.editBlockAt ?? null}
        />
        <KeyboardShortcutPlugin />
        <FloatingToolbarPlugin onOpenChange={setIsFloatingToolbarOpen} />
        <MarkdownShortcutPlugin transformers={MARKDOWN_SHORTCUT_TRANSFORMERS} />
        <WikiLinkAutocompletePlugin
          entities={entities}
          onCreateEntityFromWiki={onCreateEntityFromWiki}
          onEnsureRelation={onEnsureRelationFromWiki}
        />
        <LinkEditPlugin entities={entities} onWikiLinkClick={onWikiLinkClick} />
        <WikiLinkStatusPlugin
          entities={entities}
          edges={edges}
          ccnId={normalizedEntityId}
          visibleEntityIds={visibleEntityIds}
          createEdge={onCreateEdge}
          onCreateEntityFromWiki={onCreateEntityFromWiki}
        />
        {onWikiLinkClick && <LinkClickPlugin onLinkClick={onWikiLinkClick} interceptWikiLinks={false} />}
        <WikiLinkColorPlugin entities={entities} />
        {onWikiLinkClick && <WikiLinkHoverPlugin onWikiLinkClick={onWikiLinkClick} suppressHover={isFloatingToolbarOpen} />}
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
  onWikiLinkClick,
  onCreateEntityFromWiki,
  onEnsureRelationFromWiki,
  entities = [],
  edges = [],
  visibleEntityIds = null,
  onCreateEdge,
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
      onCreateEntityFromWiki={onCreateEntityFromWiki}
      onEnsureRelationFromWiki={onEnsureRelationFromWiki}
      entities={entities}
      edges={edges}
      visibleEntityIds={visibleEntityIds}
      onCreateEdge={onCreateEdge}
      isUnfinished={isUnfinished}
    />
  );
}
