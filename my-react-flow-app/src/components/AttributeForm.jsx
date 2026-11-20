import { useCallback, useMemo, useState, useId, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { cn } from '../lib/utils';

function InlineInput({ label, value, onChange, onEditStart, type = 'text', required = false, isHighlighted = false, fieldRef }) {
  const id = useId();
  const editScope = useRef();
  const displayValue = value === null || value === undefined ? '' : String(value);

  return (
    <span className={cn(
      'properties-field-pair',
      isHighlighted && 'animate-field-highlight',
    )}>
      <label htmlFor={id} className="properties-label">
        {label}:
        {required && <span className="properties-required">*</span>}
      </label>
      <input
        ref={fieldRef}
        id={id}
        type={type}
        value={displayValue}
        onFocus={() => { editScope.current = onEditStart?.(); }}
        onChange={(e) => onChange(e.target.value, { expectedTypedScope: editScope.current })}
        className={cn(
          'properties-input',
          isHighlighted && 'ring-2 ring-blue-500 ring-offset-1',
        )}
      />
    </span>
  );
}

function InlineSelect({ label, value, onChange, onEditStart, options = [], required = false, allowClear = false, isHighlighted = false, fieldRef }) {
  const id = useId();
  const editScope = useRef();
  const displayValue = value === null || value === undefined ? '' : String(value);

  return (
    <span className={cn(
      'properties-field-pair',
      isHighlighted && 'animate-field-highlight',
    )}>
      <label htmlFor={id} className="properties-label">
        {label}:
        {required && <span className="properties-required">*</span>}
      </label>
      <select
        ref={fieldRef}
        id={id}
        value={displayValue}
        onFocus={() => { editScope.current = onEditStart?.(); }}
        onChange={(e) => onChange(e.target.value, { expectedTypedScope: editScope.current })}
        className={cn(
          'properties-select',
          isHighlighted && 'ring-2 ring-blue-500 ring-offset-1',
        )}
      >
        <option value="" disabled={!allowClear} hidden={!allowClear}></option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt.charAt(0).toUpperCase() + opt.slice(1)}
          </option>
        ))}
      </select>
    </span>
  );
}

export function AttributeForm({ entity, onUpdate, onEditStart, highlightedField, fieldRefs, excludeFields = [] }) {
  const [isExpanded, setIsExpanded] = useState(true);
  const { getSchemaForType, getFormAttributes, getNeededAttributes } = useSchemaDiscovery();
  const allAttributes = getSchemaForType(entity.type_name);
  const formAttributeNames = getFormAttributes(entity.type_name);
  const neededAttributeNames = getNeededAttributes(entity.type_name);
  const neededSet = useMemo(
    () => new Set(Array.isArray(neededAttributeNames) ? neededAttributeNames : []),
    [neededAttributeNames],
  );
  const excludedSet = useMemo(() => new Set(excludeFields), [excludeFields]);

  // If form_attributes is declared, filter and order fields accordingly.
  // Otherwise show all attributes (backwards-compatible default).
  const schema = useMemo(() => {
    if (!formAttributeNames || !Array.isArray(formAttributeNames)) {
      return allAttributes.filter((attribute) => !excludedSet.has(attribute.name));
    }

    const attrByName = new Map(allAttributes.map((attr) => [attr.name, attr]));
    return formAttributeNames
      .map((name) => attrByName.get(name))
        .filter((attribute) => attribute && !excludedSet.has(attribute.name));
      }, [allAttributes, excludedSet, formAttributeNames]);

  const normalizeFieldValue = useCallback((field, value) => {
    const fieldType = field.type ?? field.value_type ?? 'string';
    if (value === '' && !field.required) return field.multi_valued ? [] : null;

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
    return null;
  }

  return (
    <div className="properties-panel" style={{ backgroundColor: '#ebe4da' }}>
      {/* Collapsible title bar */}
      <button
        type="button"
        className="properties-title-bar"
        style={{ backgroundColor: '#ebe4da' }}
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        aria-controls="properties-body"
      >
        <span className="properties-title-text">Data</span>
        <ChevronDown
          className={cn(
            'properties-chevron',
            !isExpanded && '-rotate-90',
          )}
          size={16}
          strokeWidth={2}
        />
      </button>

      {/* Collapsible form body */}
      <div
        id="properties-body"
        className={cn(
          'properties-body',
          !isExpanded && 'properties-body--collapsed',
        )}
      >
        <div className="properties-flow">
          {schema.map((field) => {
            const fieldType = field.type ?? field.value_type ?? 'string';
            const selectOptions = Array.isArray(field.options)
              ? field.options
              : fieldType === 'boolean'
                ? ['true', 'false']
                : [];

            return selectOptions.length > 0 ? (
              <InlineSelect
                key={field.name}
                onEditStart={onEditStart}
                fieldRef={setFieldRef(field.name)}
                label={field.label}
                value={entity[field.name]}
                options={selectOptions}
                required={field.required || neededSet.has(field.name)}
                allowClear={!field.required}
                isHighlighted={highlightedField === field.name}
                onChange={(value, options) => onUpdate(field.name, normalizeFieldValue(field, value), options)}
              />
            ) : (
              <InlineInput
                key={field.name}
                onEditStart={onEditStart}
                fieldRef={setFieldRef(field.name)}
                label={field.label}
                value={entity[field.name]}
                type={fieldType === 'integer' || fieldType === 'double' ? 'number' : 'text'}
                required={field.required || neededSet.has(field.name)}
                isHighlighted={highlightedField === field.name}
                onChange={(value, options) => onUpdate(field.name, normalizeFieldValue(field, value), options)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
