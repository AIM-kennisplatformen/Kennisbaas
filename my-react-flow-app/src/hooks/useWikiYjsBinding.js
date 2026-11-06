import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { useAtomValue } from 'jotai';
import { useYjs } from '../contexts/YjsContext';
import { loadWikiContent } from '../utils/wikiLoader';
import { getYjsTypes } from './useYjsProvider';
import { getWikiTemplateFromSchema, normalizeWikiText, schemaLoadableAtom } from '../store/schemaAtom';
import { readGraphRecord } from '../yjs/graphRecords';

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

function getEntityFromSource(entityId, entitiesSource, fallbackEntitiesMap) {
  const normalizedId = normalizeEntityId(entityId);
  if (!normalizedId) {
    return null;
  }

  if (entitiesSource) {
    if (typeof entitiesSource.get === 'function') {
      const record = entitiesSource.get(normalizedId) ?? entitiesSource.get(entityId) ?? null;
      return entitiesSource instanceof Y.Map ? readGraphRecord(record) : record;
    }

    if (Array.isArray(entitiesSource)) {
      return entitiesSource.find((entity) => String(entity?.concept_uuid) === normalizedId) ?? null;
    }

    if (typeof entitiesSource === 'object') {
      return entitiesSource[normalizedId] ?? null;
    }
  }

  return readGraphRecord(fallbackEntitiesMap?.get(normalizedId));
}

function getEntityTitle(entity) {
  if (!entity) {
    return '';
  }

  if (typeof entity.label === 'string' && entity.label.trim().length > 0) {
    return entity.label.trim();
  }

  if (typeof entity.data?.label === 'string' && entity.data.label.trim().length > 0) {
    return entity.data.label.trim();
  }

  return '';
}

/**
 * Hook for accessing wiki collaboration metadata from the shared Y.Doc.
 *
 * Important design note:
 * - `wikisMap` acts as a lightweight registry/tracker for which entity wikis exist
 * - Actual Lexical collaboration content lives in deterministic top-level
 *   `Y.XmlElement` shared types keyed as `wiki-root-{entityId}`
 * - Markdown -> Lexical conversion should happen lazily through
 *   the collaborative editor bootstrap, because Lexical owns the
 *   Lexical <-> Y.js serialization format for the editor root
 *
 * @param {Y.Doc | null} inputYdoc - Optional Y.Doc. If omitted, the hook will
 *   try to read `ydoc` from Y.js context.
 * @param {string | null} inputTeamSlug - Optional team slug. If provided, used
 *   directly instead of reading from Y.js context (which may be null when this
 *   hook is called before the YjsContext.Provider renders).
 * @returns {{
 *   getWikiXmlFragment: (entityId: string | number) => Y.XmlElement | null,
 *   seedWikisIfEmpty: (entityIds: Array<string | number>, entitiesMap?: Map<string, object> | object) => Promise<boolean>,
 *   getInitialMarkdown: (entityId: string | number, entitiesMap?: Map<string, object> | object) => Promise<string>,
 *   isSeeded: boolean,
 * }}
 */
export function useWikiYjsBinding(inputYdoc = null, inputTeamSlug = null) {
  const yjsContext = useOptionalYjsContext();
  const ydoc = inputYdoc ?? yjsContext?.ydoc ?? null;
  const teamSlug = inputTeamSlug ?? yjsContext?.teamSlug ?? null;
  const seedingPromiseRef = useRef(null);
  const [isSeeded, setIsSeeded] = useState(false);

  const schemaResult = useAtomValue(schemaLoadableAtom);
  const schema = schemaResult.state === 'hasData' ? schemaResult.data : null;

  const { wikisMap, entitiesMap } = useMemo(() => {
    if (!ydoc) {
      return {
        wikisMap: null,
        entitiesMap: null,
      };
    }

    const sharedTypes = getYjsTypes(ydoc);
    return {
      wikisMap: sharedTypes.wikisMap,
      entitiesMap: sharedTypes.entitiesMap,
    };
  }, [ydoc]);

  useEffect(() => {
    if (!wikisMap) {
      setIsSeeded(false);
      return undefined;
    }

    const syncSeededState = () => {
      setIsSeeded(wikisMap.size > 0);
    };

    syncSeededState();
    wikisMap.observe(syncSeededState);

    return () => {
      wikisMap.unobserve(syncSeededState);
    };
  }, [wikisMap]);

  const getWikiXmlFragment = useCallback((entityId) => {
    const normalizedId = normalizeEntityId(entityId);

    if (!ydoc || !wikisMap || !normalizedId) {
      return null;
    }

    const rootName = `wiki-root-${normalizedId}`;
    const existingRootBeforeGet = ydoc.share.get(rootName);
    const hadRegistryEntry = wikisMap.has(normalizedId);

    if (!hadRegistryEntry) {
      ydoc.transact(() => {
        wikisMap.set(normalizedId, 'registered');
      }, 'wiki:register');

      console.log('[useWikiYjsBinding] Registered wiki entry', {
        entityId: normalizedId,
      });
    }

    const wikiRoot = ydoc.get(rootName, Y.XmlElement);

    console.log('[useWikiYjsBinding] getWikiXmlFragment', {
      entityId: normalizedId,
      rootName,
      hadRegistryEntry,
      rootExistedBeforeGet: Boolean(existingRootBeforeGet),
      rootLengthAfterGet: typeof wikiRoot?.length === 'number' ? wikiRoot.length : null,
      rootStringLengthAfterGet: typeof wikiRoot?.toString === 'function' ? wikiRoot.toString().length : null,
    });

    return wikiRoot;
  }, [ydoc, wikisMap]);

  const getInitialMarkdown = useCallback(async (entityId, entitiesSource = null) => {
    const normalizedId = normalizeEntityId(entityId);

    if (!normalizedId) {
      return '';
    }

    // Resolve this entity's type template up front so we can fall back to it
    // when no wiki content exists yet (fresh/typed node). The template is the
    // starting point authors edit; the server treats template-only content as
    // "no wiki" so such a node still shows up as unfinished.
    const entity = getEntityFromSource(normalizedId, entitiesSource, entitiesMap);
    const typeName = entity?.type_name ?? entity?.data?.type_name ?? null;
    const template = getWikiTemplateFromSchema(schema, typeName);

    if (!teamSlug) {
      console.warn('[useWikiYjsBinding] Cannot load wiki content without teamSlug');
      return template;
    }

    console.log('[useWikiYjsBinding] Loading initial markdown from backend API', {
      entityId: normalizedId,
      teamSlug,
    });

    const markdown = await loadWikiContent(normalizedId, teamSlug);
    // Use normalizeWikiText (strips zero-width chars + whitespace) to decide
    // whether stored content is "real": raw trim() leaves U+200B, so a doc
    // that is only template scaffolding would falsely count as having content.
    const hasStoredContent = normalizeWikiText(markdown).length > 0;
    const resolved = hasStoredContent ? markdown : template;

    console.log('[useWikiYjsBinding] Initial markdown result', {
      entityId: normalizedId,
      teamSlug,
      typeName,
      markdownLength: markdown.length,
      usedTemplateFallback: !hasStoredContent && template.length > 0,
      hasVisibleText: normalizeWikiText(resolved).length > 0,
      preview: resolved.slice(0, 80),
    });

    return resolved;
  }, [teamSlug, entitiesMap, schema]);

    const seedWikisIfEmpty = useCallback(async (entityIds = [], entitiesSource = null) => {
    if (!ydoc || !wikisMap) {
      console.warn('[useWikiYjsBinding] Cannot seed wiki registry entries without a Y.Doc');
      return false;
    }

    const normalizedIds = [...new Set(
      (entityIds ?? [])
        .map((entityId) => normalizeEntityId(entityId))
        .filter(Boolean)
    )];

    if (normalizedIds.length === 0) {
      console.log('[useWikiYjsBinding] Skipping wiki seed because there are no entity IDs yet');
      return false;
    }

    if (wikisMap.size > 0) {
      console.log('[useWikiYjsBinding] Wiki registry entries already exist, skipping bulk seed', {
        registryCount: wikisMap.size,
      });
      setIsSeeded(true);
      return false;
    }

    if (seedingPromiseRef.current) {
      return seedingPromiseRef.current;
    }

    seedingPromiseRef.current = (async () => {
      console.log('[useWikiYjsBinding] Bulk seeding wiki registry entries', {
        entityCount: normalizedIds.length,
      });

      ydoc.transact(() => {
        normalizedIds.forEach((normalizedId, index) => {
          if (wikisMap.has(normalizedId)) {
            return;
          }

          wikisMap.set(normalizedId, 'registered');

          const entity = getEntityFromSource(normalizedId, entitiesSource, entitiesMap);
          console.log('[useWikiYjsBinding] Seeded wiki registry entry', {
            progress: `${index + 1}/${normalizedIds.length}`,
            entityId: normalizedId,
            title: getEntityTitle(entity) || null,
          });
        });
      }, 'wiki:bulk-seed');

      setIsSeeded(true);

      console.log('[useWikiYjsBinding] Wiki registry seeding complete', {
        registryCount: wikisMap.size,
      });

      return true;
    })().finally(() => {
      seedingPromiseRef.current = null;
    });

    return seedingPromiseRef.current;
  }, [ydoc, wikisMap, entitiesMap]);

  return {
    getWikiXmlFragment,
    seedWikisIfEmpty,
    getInitialMarkdown,
    isSeeded,
  };
}
