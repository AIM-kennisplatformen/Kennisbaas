import { useCallback, useMemo, useState, useId, useRef } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useSchemaDiscovery } from '../hooks/useSchemaDiscovery';
import { cn } from '../lib/utils';
import { Hint } from './Hint';

const EMPTY_VALUES = [];
const BOOLEAN_OPTIONS = ['true', 'false'];
const isNumeric = (type) => type === 'integer' || type === 'double';
const choiceLabel = (value) => value.charAt(0).toUpperCase() + value.slice(1);

function normalizeValue(type, value) {
  if (isNumeric(type)) return value === '' ? value : Number(value);
  if (type === 'boolean') return value === true || value === 'true';
  return value;
}

function FieldLabel({ id, label, describedBy }) {
  return (
    <label htmlFor={id} className="properties-label">
      {label}:
      {describedBy && <span className="properties-needed" aria-hidden="true">*</span>}
    </label>
  );
}

function InlineInput({ label, value, onChange, onEditStart, type = 'text', describedBy, isHighlighted = false, fieldRef }) {
  const id = useId();
  const editScope = useRef();
  const displayValue = value === null || value === undefined ? '' : String(value);

  return (
    <span className={cn(
      'properties-field-pair',
      isHighlighted && 'animate-field-highlight',
    )}>
      <FieldLabel id={id} label={label} describedBy={describedBy} />
      <input
        ref={fieldRef}
        id={id}
        aria-describedby={describedBy}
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

function InlineSelect({ label, value, onChange, onEditStart, options = [], describedBy, isHighlighted = false, fieldRef }) {
  const id = useId();
  const editScope = useRef();
  const displayValue = value === null || value === undefined ? '' : String(value);

  return (
    <span className={cn(
      'properties-field-pair',
      isHighlighted && 'animate-field-highlight',
    )}>
      <FieldLabel id={id} label={label} describedBy={describedBy} />
      <select
        ref={fieldRef}
        id={id}
        aria-describedby={describedBy}
        value={displayValue}
        onFocus={() => { editScope.current = onEditStart?.(); }}
        onChange={(e) => onChange(e.target.value, { expectedTypedScope: editScope.current })}
        className={cn(
          'properties-select',
          isHighlighted && 'ring-2 ring-blue-500 ring-offset-1',
        )}
      >
        <option value=""></option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {choiceLabel(opt)}
          </option>
        ))}
      </select>
    </span>
  );
}

function InlineList({ label, type, options, values = EMPTY_VALUES, describedBy, isHighlighted, fieldRef, onEditStart, onChange }) {
  const id = useId();
  const controlRef = useRef(null);
  const editScope = useRef();
  const [draft, setDraft] = useState('');
  const hasChoices = options.length > 0;
  const choices = hasChoices ? options.filter((option) => !values.includes(normalizeValue(type, option))) : options;
  const focusControl = () => controlRef.current?.focus();
  const captureScope = () => { editScope.current = onEditStart?.(); };
  const controlProps = {
    id,
    'aria-describedby': describedBy,
    ref: (element) => { controlRef.current = element; fieldRef(element); },
    onFocus: () => { if (!draft) captureScope(); },
    className: cn(hasChoices ? 'properties-select' : 'properties-input', isHighlighted && 'ring-2 ring-blue-500 ring-offset-1'),
  };

  const add = (raw) => {
    if (raw === '') return;
    const value = normalizeValue(type, raw);
    if (values.includes(value) || onChange([...values, value], { expectedTypedScope: editScope.current })) {
      setDraft('');
    }
  };
  const remove = (value) => {
    if (onChange(values.filter((item) => item !== value), { expectedTypedScope: onEditStart?.() })) focusControl();
  };

  return (
    <form
      className={cn('properties-multi-value properties-field-pair flex-wrap items-center', isHighlighted && 'animate-field-highlight')}
      onSubmit={(event) => {
        event.preventDefault();
        add(draft.trim());
        focusControl();
      }}
    >
      <FieldLabel id={id} label={label} describedBy={describedBy} />
      {values.length > 0 && (
        <ul aria-label={`${label} values`} className="flex min-w-0 max-w-full flex-wrap gap-1">
          {values.map((value) => {
            const caption = hasChoices ? choiceLabel(String(value)) : String(value);
            return (
              <li key={caption} className="inline-flex max-w-full items-center gap-1 rounded-full bg-white/70 px-2 py-0.5 text-xs leading-5 text-stone-700">
                <span className="min-w-0 whitespace-normal wrap-anywhere">{caption}</span>
                <Hint label={`Remove ${caption}`}>
                  <button type="button" aria-label={`Remove ${caption} from ${label}`}
                    className="shrink-0 cursor-pointer rounded-full p-0.5 hover:text-rose-700"
                    onClick={() => remove(value)}>
                    <X size={12} aria-hidden="true" />
                  </button>
                </Hint>
              </li>
            );
          })}
        </ul>
      )}
      {hasChoices ? (
        <select {...controlProps} value="" onChange={(event) => add(event.target.value)}>
          <option value="" disabled>{choices.length ? 'Add a value' : 'All values added'}</option>
          {choices.map((option) => <option key={option} value={option}>{choiceLabel(option)}</option>)}
        </select>
      ) : (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1">
          <input {...controlProps}
            type={isNumeric(type) ? 'number' : type === 'datetime' ? 'datetime-local' : 'text'}
            step={type === 'integer' ? 1 : 'any'}
            min={type === 'integer' ? Number.MIN_SAFE_INTEGER : undefined}
            max={type === 'integer' ? Number.MAX_SAFE_INTEGER : undefined}
            value={draft} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing || !draft) return;
              event.preventDefault();
              event.stopPropagation();
              setDraft('');
              captureScope();
            }}
          />
          <button type="submit" aria-label={`Add ${label}`} disabled={!draft.trim()}
            className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium leading-5 text-stone-700 enabled:cursor-pointer enabled:bg-white/70 enabled:hover:bg-white disabled:opacity-40">
            Add
          </button>
        </span>
      )}
    </form>
  );
}

export function AttributeForm({ entity, onUpdate, onEditStart, highlightedField, fieldRefs, excludeFields = [] }) {
  const [isExpanded, setIsExpanded] = useState(true);
  const neededDescriptionId = useId();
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
        {neededSet.size > 0 && (
          <span id={neededDescriptionId} className="sr-only">
            Needed to finish the concept. You can leave this field empty.
          </span>
        )}
        <div className="properties-flow">
          {schema.map((field) => {
            const fieldType = field.type ?? field.value_type ?? 'string';
            const selectOptions = field.options?.length ? field.options : fieldType === 'boolean' ? BOOLEAN_OPTIONS : EMPTY_VALUES;
            const describedBy = neededSet.has(field.name) ? neededDescriptionId : undefined;
            const highlight = highlightedField === field.name;
            const fieldRef = setFieldRef(field.name);
            const changeValue = (value, options) => onUpdate(field.name, value, options);

            if (field.multi_valued) return (
              <InlineList
                key={`${entity.concept_uuid}:${entity.type_name}:${field.name}`}
                label={field.label}
                type={fieldType}
                options={selectOptions}
                values={entity[field.name]}
                describedBy={describedBy}
                isHighlighted={highlight}
                fieldRef={fieldRef}
                onEditStart={onEditStart}
                onChange={changeValue}
              />
            );
            const changeScalar = (value, options) => changeValue(
              value === '' ? null : normalizeValue(fieldType, value), options,
            );

            return selectOptions.length > 0 ? (
              <InlineSelect
                key={field.name}
                onEditStart={onEditStart}
                fieldRef={fieldRef}
                label={field.label}
                value={entity[field.name]}
                options={selectOptions}
                describedBy={describedBy}
                isHighlighted={highlight}
                onChange={changeScalar}
              />
            ) : (
              <InlineInput
                key={field.name}
                onEditStart={onEditStart}
                fieldRef={fieldRef}
                label={field.label}
                value={entity[field.name]}
                type={isNumeric(fieldType) ? 'number' : 'text'}
                describedBy={describedBy}
                isHighlighted={highlight}
                onChange={changeScalar}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
