import { useState } from 'react';

import { Button } from '../components/ui/button';

/**
 * The way into a published knowledgebase (#109).
 *
 * A visitor has no team, so nothing decides for them which part of the graph
 * they are looking at. They pick it here, and the pick goes to the server —
 * the graph they receive contains only what they chose.
 */
export function DomainChooser({ knowledgebaseName, fieldName, values, onConfirm }) {
  const [selected, setSelected] = useState(() => new Set());

  const toggle = (value) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  return (
    <div
      data-testid="public-domain-chooser"
      className="mx-auto mt-24 max-w-xl rounded-xl border border-slate-200 bg-white p-8 shadow-sm"
    >
      <h1 className="text-xl font-semibold text-slate-900">{knowledgebaseName}</h1>
      <p className="mt-2 text-sm text-slate-600">
        Choose which
        {' '}
        {fieldName || 'part of the graph'}
        {' '}
        you want to explore. You can change this later.
      </p>
      <ul className="mt-6 space-y-2">
        {values.map((value) => (
          <li key={value}>
            <label className="flex items-center gap-3 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={selected.has(value)}
                onChange={() => toggle(value)}
                data-testid={`public-domain-option-${value}`}
              />
              {value}
            </label>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        className="mt-6"
        disabled={selected.size === 0}
        data-testid="public-domain-confirm"
        onClick={() => onConfirm([...selected])}
      >
        Explore
      </Button>
    </div>
  );
}
