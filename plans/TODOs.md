- upgrade typedb
- upgrade Lexical
- Kleuren concepten in todo-list
- formatting options in wiki editor
- re-layout als een gebruiker inlogt.
- placeholder "Enter markdown text" moet anders.

---

- Todo list in app has double entries
- [DEPRECATED] atomFamily is deprecated and will be removed in v3. Please use the `jotai-family` package instead: [https://github.com/jotaijs/jotai-family](https://github.com/jotaijs/jotai-family)
- Have Hocus load data, instead of clients.
- error: Encountered two children with the same key, `%s`. Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version.
- why are we seeing lots of connect/disconnects when starting ws connection?
- users/teams/knowledgebase admin.
- node wordt breder als titel geedit wordt.

---

- TMS: wrap around for up-down keys, no icons, highlight letters that caused match when filtering. ~~Fontsize smaller. Filter on bottom.~~ ✅ done in story 006.
- animating border for UFC's and another for unfinished nodes.
- ESC does not work in editor panel
- ~~Doubleclick to create Node: Node should be centered around click location ?. Perhaps create node first (UFC), then TMS .~~ ✅ done in story 006.
- It the user leaves a node title or edge label empty, it should become "????". Not while editing, but when leaving edit mode.
- Hover over edge label should increase it's size (centered) after tooltip delay.

---

- I worry that we have lots of logic regarding when a node becomes CCN, and when it mustn't. Review for correctness in edgecases and possible simplifications (code, not functionality)