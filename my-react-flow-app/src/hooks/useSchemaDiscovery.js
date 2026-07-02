import { useCallback, useMemo } from 'react';
import { useAtomValue } from 'jotai';
import {
  getAttributesFromSchema,
  getBaseAttributesFromSchema,
  getFormAttributesFromSchema,
  getNeededAttributesFromSchema,
  getStyleFromSchema,
  getWikiTemplateFromSchema,
  schemaLoadableAtom,
} from '../store/schemaAtom';

export function useSchemaDiscovery() {
  const schemaResult = useAtomValue(schemaLoadableAtom);

  const schema = schemaResult.state === 'hasData' ? schemaResult.data : null;
  const loading = schemaResult.state === 'loading';
  const error = schemaResult.state === 'hasError' ? schemaResult.error : null;

  const getSchemaForType = useCallback((typeName) => {
    return getAttributesFromSchema(schema, typeName);
  }, [schema]);

  const getEntityStyle = useCallback((typeName) => {
    return getStyleFromSchema(schema, typeName);
  }, [schema]);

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

  const getWikiTemplate = useCallback((typeName) => {
    return getWikiTemplateFromSchema(schema, typeName);
  }, [schema]);

  return useMemo(() => ({
    schema,
    loading,
    error,
    getSchemaForType,
    getEntityStyle,
    getAvailableTypes,
    getBaseAttributes,
    getFormAttributes,
    getNeededAttributes,
    getWikiTemplate,
  }), [error, getAvailableTypes, getBaseAttributes, getEntityStyle, getFormAttributes, getNeededAttributes, getWikiTemplate, getSchemaForType, loading, schema]);
}
