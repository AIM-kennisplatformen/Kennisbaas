import { useCallback, useMemo } from 'react';
import { useAtomValue } from 'jotai';
import {
  getAttributesFromSchema,
  getBaseAttributesFromSchema,
  getFormAttributesFromSchema,
  getGraphSubsetFromSchema,
  getNeededAttributesFromSchema,
  getStyleFromSchema,
  getSubtitleAttributesFromSchema,
  getWikiTemplateFromSchema,
  schemaLoadableAtom,
  schemaPresentationAtom,
  schemaReadinessAtom,
} from '../store/schemaAtom';

export function useSchemaDiscovery() {
  const schemaResult = useAtomValue(schemaLoadableAtom);
  const { ready, contextIdentity } = useAtomValue(schemaReadinessAtom);
  const presentation = useAtomValue(schemaPresentationAtom);

  const schema = ready ? schemaResult.data : null;
  const loading = schemaResult.state === 'loading';
  const error = schemaResult.state === 'hasError' ? schemaResult.error : null;

  const getSchemaForType = useCallback((typeName) => {
    return getAttributesFromSchema(schema, typeName);
  }, [schema]);

  const getEntityStyle = useCallback((typeName) => {
    return getStyleFromSchema(presentation, typeName);
  }, [presentation]);

  const getAvailableTypes = useCallback(() => {
    if (!schema) {
      return [];
    }

    return schema.concept_types?.map((type) => type.type_name) || [];
  }, [schema]);

  const getBaseAttributes = useCallback(() => {
    return getBaseAttributesFromSchema(schema);
  }, [schema]);

  const getFormAttributes = useCallback((typeName) => {
    return getFormAttributesFromSchema(schema, typeName);
  }, [schema]);

  const getNeededAttributes = useCallback((typeName) => {
    return getNeededAttributesFromSchema(schema, typeName);
  }, [schema]);

  const getSubtitleAttributes = useCallback((typeName) => {
    return getSubtitleAttributesFromSchema(presentation, typeName);
  }, [presentation]);

  const getWikiTemplate = useCallback((typeName) => {
    return getWikiTemplateFromSchema(schema, typeName);
  }, [schema]);

  const graphSubset = useMemo(() => getGraphSubsetFromSchema(schema), [schema]);

  return useMemo(() => ({
    schema,
    ready,
    contextIdentity,
    loading,
    error,
    getSchemaForType,
    getEntityStyle,
    getAvailableTypes,
    getBaseAttributes,
    getFormAttributes,
    getNeededAttributes,
    getSubtitleAttributes,
    getWikiTemplate,
    graphSubset,
  }), [
    error,
    contextIdentity,
    getAvailableTypes,
    getBaseAttributes,
    getEntityStyle,
    getFormAttributes,
    getNeededAttributes,
    getSchemaForType,
    getSubtitleAttributes,
    getWikiTemplate,
    graphSubset,
    loading,
    ready,
    schema,
  ]);
}
