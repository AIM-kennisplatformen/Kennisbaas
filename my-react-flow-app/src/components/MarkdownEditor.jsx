import { useEffect } from 'react';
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
import { $getNearestNodeFromDOMNode } from 'lexical';
import { ClickableLinkPlugin } from '@lexical/react/LexicalClickableLinkPlugin';
import { WikiLinkNode, $isWikiLinkNode } from '../nodes/WikiLinkNode';
import { WIKI_LINK } from '../transformers/WikiLinkTransformer';
import { WikiLinkColorPlugin } from '../plugins/WikiLinkColorPlugin';

// Plugin to initialize editor state from markdown
function InitializeMarkdownPlugin({ markdown, transformers }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (markdown) {
      editor.update(() => {
        $convertFromMarkdownString(markdown, transformers);
      });
    }
  }, [editor, markdown, transformers]);

  return null;
}

// Plugin to handle changes and convert back to markdown
function OnChangeMarkdownPlugin({ onChange, transformers }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const markdown = $convertToMarkdownString(transformers);
        onChange?.(markdown);
      });
    });
  }, [editor, onChange, transformers]);

  return null;
}

// Plugin to handle link clicks
function LinkClickPlugin({ onLinkClick }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (!onLinkClick) return;

    const handleClick = (event) => {
      let target = event.target;
      
      // Check for both <a> tags and wiki-link spans
      // Also check parent elements since WikiLinkNode is now an ElementNode
      // and the click might be on the child TextNode's span
      let isLink = target.tagName === 'A';
      let isWikiLink = target.classList.contains('wiki-link') || target.hasAttribute('data-wiki-target');
      
      // If not found, check parent element (for ElementNode children)
      if (!isLink && !isWikiLink && target.parentElement) {
        const parent = target.parentElement;
        isLink = parent.tagName === 'A';
        isWikiLink = parent.classList.contains('wiki-link') || parent.hasAttribute('data-wiki-target');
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
  }, [editor, onLinkClick]);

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

export function MarkdownEditor({ markdown = '', onChange, onLinkClick, entities = [], isUnfinished = false }) {
  const editorTheme = createEditorTheme(isUnfinished);
  
  const initialConfig = {
    namespace: 'MarkdownEditor',
    theme: editorTheme,
    onError: (error) => {
      console.error('Lexical error:', error);
    },
    nodes: [
      HeadingNode,
      ListNode,
      ListItemNode,
      QuoteNode,
      CodeNode,
      LinkNode,
      WikiLinkNode,
    ],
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