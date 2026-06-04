import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { mergeRegister } from '@lexical/utils';
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  COMMAND_PRIORITY_NORMAL,
  KEY_ESCAPE_COMMAND,
  SELECTION_CHANGE_COMMAND,
} from 'lexical';
import {
  readSelectionState,
  toggleBulletList,
  toggleHeading,
  toggleInlineFormat,
  toggleNumberedList,
  toggleQuote,
  setParagraph,
} from './formatUtils';

const TOOLBAR_VERTICAL_GAP = 8;
const EDGE_MARGIN = 8;

const HEADING_OPTIONS = [
  { id: 'h1', label: 'Heading 1' },
  { id: 'h2', label: 'Heading 2' },
  { id: 'h3', label: 'Heading 3' },
  { id: 'paragraph', label: 'Paragraph' },
];

const HEADING_LABELS = {
  paragraph: 'Normal',
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
};

const HIDDEN_STATE = {
  visible: false,
  rect: null,
  bold: false,
  italic: false,
  code: false,
  highlight: false,
  blockType: 'paragraph',
};

function serializeRect(rect) {
  return {
    top: rect.top,
    left: rect.left,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

export function FloatingToolbarPlugin() {
  const [editor] = useLexicalComposerContext();
  const [state, setState] = useState(HIDDEN_STATE);
  const [headingMenuOpen, setHeadingMenuOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0 });
  const [menuDirection, setMenuDirection] = useState('down');
  const toolbarRef = useRef(null);
  const headingTriggerRef = useRef(null);
  const dismissedRef = useRef(false);

  const hide = useCallback(() => {
    setHeadingMenuOpen(false);
    setState((prev) => (prev.visible ? HIDDEN_STATE : prev));
  }, []);

  const updateToolbar = useCallback(() => {
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      const rootElement = editor.getRootElement();
      const nativeSelection = window.getSelection();

      if (
        dismissedRef.current ||
        !$isRangeSelection(selection) ||
        selection.isCollapsed() ||
        rootElement === null ||
        nativeSelection === null ||
        nativeSelection.rangeCount === 0 ||
        !rootElement.contains(nativeSelection.anchorNode)
      ) {
        setState((prev) => (prev.visible ? HIDDEN_STATE : prev));
        return;
      }

      const domRange = nativeSelection.getRangeAt(0);
      const rect = domRange.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setState((prev) => (prev.visible ? HIDDEN_STATE : prev));
        return;
      }

      const formats = readSelectionState();
      setState({ visible: true, rect: serializeRect(rect), ...formats });
    });
  }, [editor]);

  // React to Lexical selection changes and editor updates.
  useEffect(() => {
    return mergeRegister(
      editor.registerUpdateListener(() => updateToolbar()),
      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          updateToolbar();
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        () => {
          if (headingMenuOpen) {
            setHeadingMenuOpen(false);
            return true;
          }
          if (state.visible) {
            dismissedRef.current = true;
            hide();
            return true; // consume so the editor panel stays open (decision D-3)
          }
          return false;
        },
        COMMAND_PRIORITY_NORMAL,
      ),
    );
  }, [editor, updateToolbar, headingMenuOpen, state.visible, hide]);

  // Native selectionchange covers pure-DOM selections (mouse drags, programmatic).
  useEffect(() => {
    const handleSelectionChange = () => updateToolbar();
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [updateToolbar]);

  // Starting a new selection gesture clears a previous Escape dismissal.
  useEffect(() => {
    const rootElement = editor.getRootElement();
    const clearDismissed = () => {
      dismissedRef.current = false;
    };
    rootElement?.addEventListener('pointerdown', clearDismissed);
    return () => rootElement?.removeEventListener('pointerdown', clearDismissed);
  }, [editor]);

  // Reposition on scroll/resize while visible.
  useEffect(() => {
    if (!state.visible) {
      return undefined;
    }
    const reposition = () => updateToolbar();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [state.visible, updateToolbar]);

  // Compute clamped, collision-aware coordinates once we know the toolbar size.
  useLayoutEffect(() => {
    if (!state.visible || !state.rect || !toolbarRef.current) {
      return;
    }
    const toolbar = toolbarRef.current;
    const width = toolbar.offsetWidth;
    const height = toolbar.offsetHeight;
    const viewportWidth = window.innerWidth;

    const viewportHeight = window.innerHeight;

    let top = state.rect.top - height - TOOLBAR_VERTICAL_GAP;
    if (top < EDGE_MARGIN) {
      // Not enough room above — flip below the selection.
      top = state.rect.bottom + TOOLBAR_VERTICAL_GAP;
    }
    // Keep the toolbar on screen even if the selection is scrolled out of view,
    // so it stays clickable (matches Notion/Medium bubble-menu behaviour).
    top = Math.max(EDGE_MARGIN, Math.min(top, viewportHeight - height - EDGE_MARGIN));

    const centre = state.rect.left + state.rect.width / 2;
    let left = centre - width / 2;
    left = Math.max(EDGE_MARGIN, Math.min(left, viewportWidth - width - EDGE_MARGIN));

    setCoords({ top, left });
  }, [state.visible, state.rect]);

  // Open the heading dropdown upward when there isn't room below (e.g. when the
  // toolbar sits above a near-bottom selection).
  useLayoutEffect(() => {
    if (!headingMenuOpen || !headingTriggerRef.current) {
      return;
    }
    const MENU_ESTIMATED_HEIGHT = 170;
    const rect = headingTriggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    setMenuDirection(spaceBelow < MENU_ESTIMATED_HEIGHT ? 'up' : 'down');
  }, [headingMenuOpen, coords.top]);

  if (!state.visible) {
    return null;
  }

  const withPreservedSelection = (action) => (event) => {
    // Prevent the button from stealing focus / collapsing the selection.
    event.preventDefault();
    action();
  };

  const headingLabel = HEADING_LABELS[state.blockType] ?? 'Normal';

  return createPortal(
    <div
      ref={toolbarRef}
      data-testid="floating-toolbar"
      className="floating-toolbar"
      role="toolbar"
      aria-label="Text formatting"
      style={{ position: 'fixed', top: coords.top, left: coords.left }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div className="floating-toolbar-group">
        <button
          type="button"
          data-testid="toolbar-bold"
          className={`floating-toolbar-button${state.bold ? ' active' : ''}`}
          aria-label="Bold"
          aria-pressed={state.bold}
          title="Bold (Ctrl+B)"
          onMouseDown={withPreservedSelection(() => toggleInlineFormat(editor, 'bold'))}
        >
          <span className="floating-toolbar-icon" style={{ fontWeight: 700 }}>B</span>
        </button>
        <button
          type="button"
          data-testid="toolbar-italic"
          className={`floating-toolbar-button${state.italic ? ' active' : ''}`}
          aria-label="Italic"
          aria-pressed={state.italic}
          title="Italic (Ctrl+I)"
          onMouseDown={withPreservedSelection(() => toggleInlineFormat(editor, 'italic'))}
        >
          <span className="floating-toolbar-icon" style={{ fontStyle: 'italic' }}>I</span>
        </button>
        <button
          type="button"
          data-testid="toolbar-code"
          className={`floating-toolbar-button${state.code ? ' active' : ''}`}
          aria-label="Inline code"
          aria-pressed={state.code}
          title="Inline code (Ctrl+E)"
          onMouseDown={withPreservedSelection(() => toggleInlineFormat(editor, 'code'))}
        >
          <span className="floating-toolbar-icon" style={{ fontFamily: 'monospace' }}>{'</>'}</span>
        </button>
        <button
          type="button"
          data-testid="toolbar-highlight"
          className={`floating-toolbar-button${state.highlight ? ' active' : ''}`}
          aria-label="Highlight"
          aria-pressed={state.highlight}
          title="Highlight (Ctrl+Shift+H)"
          onMouseDown={withPreservedSelection(() => toggleInlineFormat(editor, 'highlight'))}
        >
          <span className="floating-toolbar-icon floating-toolbar-highlight-icon">H</span>
        </button>
      </div>

      <div className="floating-toolbar-divider" aria-hidden="true" />

      <div className="floating-toolbar-group floating-toolbar-heading">
        <button
          ref={headingTriggerRef}
          type="button"
          data-testid="toolbar-heading"
          className={`floating-toolbar-button floating-toolbar-heading-trigger${headingMenuOpen ? ' active' : ''}`}
          aria-label="Heading level"
          aria-haspopup="menu"
          aria-expanded={headingMenuOpen}
          data-active-block={state.blockType}
          title="Heading"
          onMouseDown={withPreservedSelection(() => setHeadingMenuOpen((open) => !open))}
        >
          <span className="floating-toolbar-icon">{headingLabel}</span>
          <span className="floating-toolbar-caret" aria-hidden="true">▾</span>
        </button>
        {headingMenuOpen && (
          <div className={`floating-toolbar-menu ${menuDirection}`} role="menu" data-testid="toolbar-heading-menu">
            {HEADING_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="menuitem"
                data-testid={`toolbar-heading-option-${option.id}`}
                className={`floating-toolbar-menu-item${state.blockType === option.id ? ' active' : ''}`}
                onMouseDown={withPreservedSelection(() => {
                  if (option.id === 'paragraph') {
                    setParagraph(editor);
                  } else {
                    toggleHeading(editor, option.id);
                  }
                  setHeadingMenuOpen(false);
                })}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="floating-toolbar-divider" aria-hidden="true" />

      <div className="floating-toolbar-group">
        <button
          type="button"
          data-testid="toolbar-bullet-list"
          className={`floating-toolbar-button${state.blockType === 'bullet' ? ' active' : ''}`}
          aria-label="Bulleted list"
          aria-pressed={state.blockType === 'bullet'}
          title="Bulleted list (Ctrl+Shift+8)"
          onMouseDown={withPreservedSelection(() => toggleBulletList(editor))}
        >
          <span className="floating-toolbar-icon">•</span>
        </button>
        <button
          type="button"
          data-testid="toolbar-numbered-list"
          className={`floating-toolbar-button${state.blockType === 'number' ? ' active' : ''}`}
          aria-label="Numbered list"
          aria-pressed={state.blockType === 'number'}
          title="Numbered list (Ctrl+Shift+7)"
          onMouseDown={withPreservedSelection(() => toggleNumberedList(editor))}
        >
          <span className="floating-toolbar-icon">1.</span>
        </button>
        <button
          type="button"
          data-testid="toolbar-quote"
          className={`floating-toolbar-button${state.blockType === 'quote' ? ' active' : ''}`}
          aria-label="Blockquote"
          aria-pressed={state.blockType === 'quote'}
          title="Blockquote (Ctrl+Shift+9)"
          onMouseDown={withPreservedSelection(() => toggleQuote(editor))}
        >
          <span className="floating-toolbar-icon">&ldquo;</span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
