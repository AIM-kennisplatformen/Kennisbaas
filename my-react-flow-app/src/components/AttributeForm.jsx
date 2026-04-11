import { useCallback, useMemo } from 'react';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { FloatingLabelInput } from './FloatingLabelInput';
import { FloatingLabelSelect } from './FloatingLabelSelect';

export function AttributeForm({ entity, onUpdate, highlightedField, fieldRefs }) {
  const { getSchemaForType, getEntityStyle, getFormAttributes } = useSchemaDiscovery();
  const allAttributes = getSchemaForType(entity.type_name);
  const formAttributeNames = getFormAttributes(entity.type_name);
  const bgColor = getEntityStyle(entity.type_name).bg_color;

  // If form_attributes is declared, filter and order fields accordingly.
  // Otherwise show all attributes (backwards-compatible default).
  const schema = useMemo(() => {
    if (!formAttributeNames || !Array.isArray(formAttributeNames)) {
      return allAttributes;
    }

    const attrByName = new Map(allAttributes.map((attr) => [attr.name, attr]));
    return formAttributeNames
      .map((name) => attrByName.get(name))
      .filter(Boolean);
  }, [allAttributes, formAttributeNames]);

  const normalizeFieldValue = useCallback((field, value) => {
    const fieldType = field.type ?? field.value_type ?? 'string';

    if (fieldType === 'integer' || fieldType === 'double') {
      if (value === '') {
        return value;
      }

      return Number(value);
    }

    if (fieldType === 'boolean') {
      if (typeof value === 'boolean') {
        return value;
      }
      return value === 'true';
    }

    return value;
  }, []);
  
  // Create a ref setter function that stores refs in the fieldRefs object
  const setFieldRef = useCallback((fieldName) => (el) => {
    if (fieldRefs) {
      fieldRefs.current[fieldName] = el;
    }
  }, [fieldRefs]);
  
  if (!schema || schema.length === 0) {
    return (
      <div
        style={{ backgroundColor: bgColor }}
        className="h-full p-6 rounded-lg flex items-center justify-center text-gray-500 italic"
      >
        No editable attributes for this entity type.
      </div>
    );
  }

  return (
    <div
      style={{ backgroundColor: bgColor }}
      className="h-full p-6 space-y-6 overflow-y-auto rounded-lg"
    >
      {schema.map((field) => {
        const fieldType = field.type ?? field.value_type ?? 'string';
        const selectOptions = Array.isArray(field.options)
          ? field.options
          : fieldType === 'boolean'
            ? ['true', 'false']
            : [];

        return selectOptions.length > 0 ? (
          <FloatingLabelSelect
            key={field.name}
            ref={setFieldRef(field.name)}
            label={field.label}
            value={String(entity[field.name] ?? '')}
            options={selectOptions}
            required={field.required}
            isHighlighted={highlightedField === field.name}
            onChange={(value) => onUpdate(field.name, normalizeFieldValue(field, value))}
          />
        ) : (
          <FloatingLabelInput
            key={field.name}
            ref={setFieldRef(field.name)}
            label={field.label}
            value={entity[field.name]}
            type={fieldType === 'integer' || fieldType === 'double' ? 'number' : 'text'}
            required={field.required}
            isHighlighted={highlightedField === field.name}
            onChange={(value) => onUpdate(field.name, normalizeFieldValue(field, value))}
          />
        );
      })}
    </div>
  );
}
