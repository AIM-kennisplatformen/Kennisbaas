import { getSchemaForType } from '../utils/entitySchema';

function getFieldWidth(value, extraChars = 1) {
  const text = value === null || value === undefined ? '' : String(value);
  return {
    minWidth: '40px',
    width: `${Math.max(text.length + extraChars, 4)}ch`,
    boxSizing: 'content-box',
    maxWidth: '100%',
  };
}

export function AttributeForm({ entity, onUpdate }) {
  const schema = getSchemaForType(entity.type);

  if (!schema || schema.length === 0) {
    return (
      <div className="h-full p-6 rounded-lg flex items-center justify-center text-muted-foreground text-sm italic">
        No editable attributes for this entity type.
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-sm leading-7">
      {schema.map((field) => {
        const value = entity[field.name];
        const displayValue = value === null || value === undefined ? '' : String(value);

        return (
          <label key={field.name} className="inline-flex max-w-full items-center gap-2">
            <span className="whitespace-nowrap text-muted-foreground">
              {field.label}
              {field.needed && <span className="ml-0.5 text-red-500">*</span>}
            </span>

            {field.type === 'select' ? (
              <select
                value={displayValue}
                onChange={(e) => onUpdate(field.name, e.target.value)}
                className="h-8 rounded-md border border-[#d8cfc3]/55 bg-[#f7f3ed]/88 px-2 text-sm text-foreground outline-none transition-colors focus:border-[#c8bdae]/80 focus:bg-[#fbf8f4] dark:border-white/10 dark:bg-[#2b2926]/88 dark:focus:border-white/14 dark:focus:bg-[#312d29]"
                style={getFieldWidth(displayValue, 3)}
                aria-label={field.label}
              >
                <option value=""></option>
                {field.options?.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt.charAt(0).toUpperCase() + opt.slice(1)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                inputMode={field.type === 'integer' ? 'numeric' : undefined}
                value={displayValue}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  const finalValue = field.type === 'integer' && nextValue !== ''
                    ? parseInt(nextValue, 10)
                    : nextValue;
                  onUpdate(field.name, finalValue);
                }}
                className="h-8 rounded-md border border-[#d8cfc3]/55 bg-[#f7f3ed]/88 px-2 text-sm text-foreground outline-none transition-colors focus:border-[#c8bdae]/80 focus:bg-[#fbf8f4] dark:border-white/10 dark:bg-[#2b2926]/88 dark:focus:border-white/14 dark:focus:bg-[#312d29]"
                style={getFieldWidth(displayValue, 1)}
                aria-label={field.label}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}
