import { useCallback } from 'react';
import { getSchemaForType } from '../utils/entitySchema';
import { getPastelColor } from '../utils/colorUtils';
import { FloatingLabelInput } from './FloatingLabelInput';
import { FloatingLabelSelect } from './FloatingLabelSelect';

export function AttributeForm({ entity, onUpdate, highlightedField, fieldRefs }) {
  const schema = getSchemaForType(entity.type);
  const bgColor = getPastelColor(entity.type);
  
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
      {schema.map(field => (
        field.type === 'select' ? (
          <FloatingLabelSelect
            key={field.name}
            ref={setFieldRef(field.name)}
            label={field.label}
            value={entity[field.name]}
            options={field.options}
            required={field.needed}
            isHighlighted={highlightedField === field.name}
            onChange={(value) => onUpdate(field.name, value)}
          />
        ) : (
          <FloatingLabelInput
            key={field.name}
            ref={setFieldRef(field.name)}
            label={field.label}
            value={entity[field.name]}
            type={field.type === 'integer' ? 'number' : 'text'}
            required={field.needed}
            isHighlighted={highlightedField === field.name}
            onChange={(value) => {
              // Convert to integer if needed
              const finalValue = field.type === 'integer' && value !== ''
                ? parseInt(value, 10)
                : value;
              onUpdate(field.name, finalValue);
            }}
          />
        )
      ))}
    </div>
  );
}