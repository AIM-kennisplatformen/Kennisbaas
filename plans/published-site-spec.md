# Published site specification

The published site is the read-only graph and wiki for a knowledge base. It uses the knowledge base's real data, captured on demand. It does not show live editor changes, seed data, or a second editable copy. Every knowledge base supports publishing, regardless of its schema. See the [implementation plan](published-site-implementation.md) for delivery and verification.

## Public address and lifecycle

The published site of a knowledge base is `https://kennisbaas.demopreview.nl/<public-slug>`. That is the canonical form, without a trailing slash; `/<public-slug>/` redirects to it. Concept pages are `/<public-slug>/concepts/<concept-id>`. The editor for the same knowledge base is `https://kennisbaas.demopreview.nl/<public-slug>/editor`, and a focused concept is `/<public-slug>/editor/concepts/<concept-id>`. The published site and the editor share one origin.

The system assigns the public slug from the knowledge base's name. It disambiguates duplicate names, handles names that do not produce a valid URL segment, and shares one namespace with the editor's top-level pages, so it reserves those names: `login`, `help`, `admin`, `teams`, `knowledgebases`, `kb`, `public`, `assets`, `api`, `editor`, `published`, and similar. A display-name change never changes the address. The public slug, not the editor slug, is the URL key for both the published site and the editor. The editor slug still names collaboration rooms and databases, and it can be reused after a deletion. Deletion reserves the public slug permanently; it is never reused.

`/` stays the editor's entry: the knowledge base chooser and sign-in. A visitor who is not signed in can still browse to existing published sites from `/`, without logging in. `/` lists the published sites, only those with an active snapshot, and offers a way to sign in.

| State | Homepage | Concept links and public data |
| --- | --- | --- |
| No snapshot has been published | The current knowledge base name and **Under construction**. No graph, wiki, or search. Not indexable. | Unavailable. No knowledge content is returned. |
| Published | The latest successful snapshot, available without an account. | Current snapshot only. Published concept pages are indexable. |
| Taken down by an admin | Back to the named **Under construction** page. | Unavailable. There is no old snapshot to browse or restore. |
| Unknown or deleted | `404`, without the old name or content. | `404`. |

The named **Under construction** page intentionally reveals that the knowledge base exists. It does not reveal its contents or membership. Downtime is not an unpublished state: a temporary inability to read the site reports a temporary error. Takedown stops further reads through the service; it cannot recall copies already downloaded or indexed elsewhere.

Retire `/cloud.html` with `404`; do not redirect it to DEMAND. The legacy `/public/<editor-slug>` page redirects to the published site. Old `/kb/<editor-slug>` and `/kb/<editor-slug>/node/<concept-id>` editor links redirect to the new editor URLs. Neither redirect has a separate live reader. Old anonymous API paths must not provide a way to read the live editor or an inactive snapshot. No existing knowledge base is automatically published, including any that were public in the old reader.

## Publishing in the editor

- Anyone with full access to the knowledge base can **Publish**. Being an admin is not required. A person who can access only some subsets cannot publish the whole base. This rule applies in the backend, not only to button visibility.
- Only admins can **Take down**. To bring the site back, someone with full access must publish the current state again. There is no public history, restore button, or link to a previous snapshot.
- Confirm before a site goes from **Under construction** to public, including the first publish after takedown. The confirmation says that publishing makes the whole knowledge base publicly readable. Updating an already public site needs only one click.
- A publish includes the publisher's pending editor changes and all changes that have reached the shared editor at the capture point. The capture point is set by the server after the publisher's pending changes have been sent in order. A teammate's edits that have not reached the server yet, and edits arriving after capture, wait for the next publish. If the publisher's pending changes cannot be confirmed, fail the publish rather than show an older version as success.
- One publish can run per knowledge base. A second publisher sees that a publish is in progress and can try again when it ends. Don't queue another publish that might capture later edits without a new click. Normal editing can continue after the capture point. An admin takedown or knowledge base deletion cancels any in-progress publish; it cannot bring the site back later.
- The previous snapshot stays public while its replacement is prepared. A failed first publish leaves **Under construction** in place; a failed update leaves the last successful snapshot intact. The editor reports success only when the new snapshot is available. A reader sees one complete version, not a mixture of old and new data.
- In the editor, show the public address, publication state, who last published and when, and whether there are unpublished changes. These are editorial details, not public publisher attribution. Edits that occur during publishing are still unpublished even after that attempt succeeds. Don't report **Up to date** when the current state cannot be checked. Keep last-successful publisher and time for editorial reference after takedown; no retained snapshot is needed for this.

## What's in a snapshot

Capture concepts, relationships, endpoint identities, stored directions and labels, wiki text, all schema-defined concept and relationship fields, and the schema and subset information needed to display them. The published title and subset labels belong to the snapshot; editor renames and subset changes do not change an already published site. **Under construction** uses the current name.

There is no editorial draft workflow or separate approval step. An unfinished shared concept is part of the captured knowledge base. Show a neutral fallback label for a concept without a usable name. Missing wiki text is valid. The published site does not expose account or team data, the editor's Changes feed, collaboration state, or storage internals. Treat names, properties, and wiki content as authored data, not executable HTML or script.

## Reading and navigating

- Group by subset when the schema defines subsets, and by concept type otherwise. A concept belongs in every matching subset, but it has one identity, one search result, and counts once in site-wide totals. Show a **No subset** group only if the snapshot contains concepts with no matching configured subset. Keep relationships even if their endpoints are in different subsets.
- Show individual concepts immediately for small graphs. Start large graphs with an overview; when opening a large group, show a bounded set of concepts and let readers reveal more until they have seen the whole group. Use a stable ordering, and don't take concepts out of search or direct navigation just because they aren't drawn yet.
- Browsing a subset shows connections to closed subsets as grouped counts. Focusing a concept reveals its direct relationships across all subsets, with the real endpoints and direction. Counts for a grouped connection count unique relationships; rendering one concept under several subsets doesn't create extra concepts or relationships in the snapshot.
- Search covers titles, descriptions, schema-defined metadata, and full wiki text across the entire current published snapshot. The subset currently open on screen does not limit results. Search and article reads don't require downloading every wiki article on initial load.
- Each concept has a shareable canonical URL at `/<public-slug>/concepts/<concept-id>`. Opening it or following a published wiki or search result focuses the concept and makes its article and direct relationships available. Use concept identity, not the title. The link survives a rename while the concept remains published. If a later publish removes it, return a real `404` with a way back to the published homepage. Links to another published concept never resolve against unpublished editor data.
- Published concept pages contain indexable readable content in addition to the interactive graph. Provide a sitemap of the current concept URLs at `/<public-slug>/sitemap.xml`. The root `/sitemap.xml` is a sitemap index of every published site's sitemap. The root `/robots.txt` keeps crawlers out of `/*/editor`. Exclude **Under construction** pages, noncanonical views, and unavailable concepts from indexing. Search engines decide when to crawl or remove URLs; indexing or removal is not instantaneous.
- **Open in editor** appears only for a visitor already signed in to the editor who has access to the knowledge base. Because the published pages and the editor share one origin, the reader asks the API directly with the signed-in user's token and shows the link only when the editor confirms access. The editor checks access again on navigation. Open the matching concept at `/<public-slug>/editor/concepts/<concept-id>` when it still exists and is accessible there; otherwise offer `/<public-slug>/editor` when the account is authorized to open it. Anonymous visitors, users without access, and browsers that cannot establish editor access get no link.
- Published pages and the editor share one origin, so a separate origin no longer keeps authored content away from the editor's session. Published pages therefore send a strict Content-Security-Policy: scripts only from the same origin, no inline scripts, no objects, and no framing. Authored content is still treated as data, never as script.
- Reading, searching, and moving the viewer's graph around never changes the knowledge base or its snapshot. Provide a keyboard-accessible way to reach concepts, articles, and relationships without aiming at canvas objects.

## Rollout and acceptance

Pilot on the real `kennisbaas.demopreview.nl` domain using disposable knowledge bases: at least one with subsets and one without. Verify real browser navigation, effective permissions, snapshot timing, live-edit isolation, the published-sites list on `/` for a signed-out visitor, indexing signals (`robots.txt`, sitemap index), the strict Content-Security-Policy, old URL redirects and retirement, and takedown. After the pilot passes, enable publishing for everyone with full access. A deployment or feature enablement does not itself publish any knowledge base.

The [implementation plan's verification matrix](published-site-implementation.md#verification-matrix) assigns each business behavior to one runner. These scenarios summarize the core contract:

```gherkin
Feature: Publish a knowledge base for readers

  Scenario: A full-access editor publishes a point-in-time snapshot
    Given the site is under construction and the editor has pending wiki changes
    And a teammate's graph change is already shared
    When the editor confirms Publish
    Then an anonymous reader sees both changes at the public address
    And a change made after capture is not visible until another publish

  Scenario: An admin takes down a site while an update is publishing
    Given readers can open a published concept and a replacement is being prepared
    When an admin takes down the site
    Then the homepage shows the named under construction page
    And readers cannot open the concept or get the replacement content

  Scenario: A visitor finds a concept outside the subset they are browsing
    Given a published article contains the search term only in its wiki text
    When a visitor searches while browsing a different subset
    Then the concept appears once in the results
    And its shareable address opens the site focused on it
```
