# Chrome contenteditable-in-flex warning (wiki editor)

## Symptom

When the wiki editor mounts, Chrome logs (repeatedly, once per editor instance):

```
When using "display: flex" or "display: inline-flex" on an element containing
content editable, Chrome may have unwanted focusing behavior when clicking
outside of it. Consider wrapping the content editable within a non-flex element.
```

It is a **warning**, not an error — the editor works — but it is noisy in the
browser console and in E2E logs.

## Cause

In `my-react-flow-app/src/components/MarkdownEditor.jsx`, the Lexical
`<ContentEditable>` is rendered as a **direct child of a `display: flex`
element**:

```jsx
<div className="relative h-full flex flex-col">   {/* flex parent */}
  <RichTextPlugin
    contentEditable={
      <ContentEditable className="outline-none h-full overflow-auto ..." />
    }
    placeholder={null}
    ErrorBoundary={LexicalErrorBoundary}
  />
  <WhitespaceAwarePlaceholder text="Enter wiki text..." />
  ...
</div>
```

Chrome's heuristic: a contenteditable laid out as a **flex item** can produce
unwanted focus/caret behavior when the user clicks outside it. Chrome's own
recommendation is to wrap the contenteditable in a non-flex element.

## Fix

Wrap the `ContentEditable` (and its placeholder) in a plain **non-flex** `div`
that takes the flex sizing, so the contenteditable is no longer a direct flex
child:

```jsx
<div className="relative h-full flex flex-col">
  {/* Non-flex wrapper keeps the contenteditable out of a flex context.
      Chrome warns about contenteditable directly inside display:flex. */}
  <div className="relative flex-1 min-h-0">
    <RichTextPlugin
      contentEditable={
        <ContentEditable
          className="outline-none h-full overflow-auto pt-4 pb-52 px-8 prose max-w-none text-left leading-[1.8]"
          style={{
            fontFamily: isUnfinished ? 'var(--font-handwritten)' : 'var(--font-serif)',
            fontWeight: isUnfinished ? 300 : 'inherit',
          }}
          aria-placeholder="Enter wiki text..."
        />
      }
      placeholder={null}
      ErrorBoundary={LexicalErrorBoundary}
    />
    <WhitespaceAwarePlaceholder text="Enter wiki text..." />
  </div>

  {/* Non-rendering / portal plugins can stay outside the wrapper */}
  <ClickableLinkPlugin />
  {/* ...other plugins, WikiCollaborationBridge, etc. */}
</div>
```

### Why this works and preserves layout

- The outer `flex flex-col` still drives the column layout.
- The new wrapper is a **block** element (no `display: flex`), so the
  `ContentEditable` becomes a child of a non-flex element → warning gone.
- `flex-1 min-h-0` makes the wrapper take the remaining height (replacing the
  `h-full` the contenteditable previously inherited from the flex parent), and
  `min-h-0` allows the inner `overflow-auto` to scroll correctly instead of
  overflowing the flex container.
- `relative` moves onto the wrapper so the absolutely-positioned placeholder
  still anchors to the editor area.

### Things to verify after applying

1. **Placeholder positioning** — `WhitespaceAwarePlaceholder` is likely
   `position: absolute`; confirm it still overlays the editor (hence `relative`
   on the wrapper).
2. **Scroll behavior** — long wiki content still scrolls within the editor
   (the `min-h-0` makes `overflow-auto` behave the same as before).
3. **Only the contenteditable + placeholder move inside the wrapper.** The other
   plugins (`ClickableLinkPlugin`, `LinkClickPlugin`, `WikiLinkColorPlugin`,
   `WikiLinkHoverPlugin`, `WikiCollaborationBridge`) render no inline DOM and can
   stay outside.

## Scope / risk

- Cosmetic/console-noise fix; no functional change intended.
- Single file: `my-react-flow-app/src/components/MarkdownEditor.jsx`.
- Not related to the Lexical 0.37 → 0.45 upgrade (the warning is about DOM
  layout around the contenteditable, present regardless of Lexical version).
