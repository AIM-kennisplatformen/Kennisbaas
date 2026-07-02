- upgrade typedb
- upgrade Lexical
- formatting options in wiki editor
- Undo/Redo
- Copy Paste
- Multiselect
- Schema Stijn
- Click on editor hide todo panel
- Todo list in app has double entries
- [DEPRECATED] atomFamily is deprecated and will be removed in v3. Please use the `jotai-family` package instead: [https://github.com/jotaijs/jotai-family](https://github.com/jotaijs/jotai-family)
- 
- error: Encountered two children with the same key, `%s`. Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version.
- 
- users/teams/knowledgebase admin.
- node wordt breder als titel geedit wordt.
- add api tests for backend-only things.

---

- TMS: wrap around for up-down keys, no icons, highlight letters that caused match when filtering. ~~Fontsize smaller. Filter on bottom.~~ ✅ done in story 006.
- animating border for UFC's and another for unfinished nodes.
- ESC does not work in editor panel
- ~~Doubleclick to create Node: Node should be centered around click location ?. Perhaps create node first (UFC), then TMS .~~ ✅ done in story 006.
- It the user leaves a node title or edge label empty, it should become "????". Not while editing, but when leaving edit mode.
- Hover over edge label should increase it's size (centered) after tooltip delay.

---

- I worry that we have lots of logic regarding when a node becomes CCN, and when it mustn't. Review for correctness in edgecases and possible simplifications (code, not functionality)

---

- Graph persistence is slow (~2.4s to write 87 records to TypeDB; ~8s per reload). Root cause is N+1 TypeDB transactions in `upsert_full_graph`, not the Lexical upgrade. Analysis + suggested fixes: [`plans/graph-persistence-performance.md`](graph-persistence-performance.md).
- Chrome warns "contenteditable inside display:flex" in the wiki editor (`MarkdownEditor.jsx`) — wrap the `ContentEditable` in a non-flex `div`. Analysis + fix: [`plans/contenteditable-flex-warning.md`](contenteditable-flex-warning.md).

---

- Published wiki-omgeving is waarin filters en analyses gedaan kunnen worden. wiki pages tonen local graph. + domain graphs
- 1 grote graph, maar filter op owner maakt graph behapbaar voor editor in werkgroep.
- ***ps**,sp*,pp,ss link onderscheid wordt getoond, maar intern geen separate subtypes. (wellicht ook gebruiken als gewicht voor layout algs)
- seeding via tql files (ipv json door HcsPcs)
- css-classes based on origin, dest types.
- legenda venstertje (evt minimap-tab)
- notes & stories in wiki pagina.
