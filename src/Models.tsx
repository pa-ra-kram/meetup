import React, { useState } from 'react';

type Model = { id: string; label: string; info?: string; efforts: string[]; credits?: boolean };
export type Catalog = Record<string, Model[]>;
export type Choices = { models: Record<string, string>; effort: Record<string, string> };

export function ModelRow({
  id,
  name,
  list,
  selection,
  change,
}: {
  id: string;
  name: string;
  list: Model[];
  selection: Choices;
  change: (model: string, effort: string) => void;
}) {
  const value = selection.models[id] || '';
  const effort = selection.effort[id] || '';
  const current = list.find((x) => x.id === value);
  const [manual, setManual] = useState(false);
  const custom = manual || (!!value && !current);
  const levels = current?.efforts ?? (id === 'gemini' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']);
  return (
    <>
      <div className="pair">
        <select
          aria-label={name + ' model'}
          value={custom ? 'custom' : value}
          onChange={(e) => {
            const next = e.target.value;
            setManual(next === 'custom');
            if (next !== 'custom') {
              const supported = list.find((x) => x.id === next)?.efforts;
              change(next, supported?.includes(effort) ? effort : '');
            }
          }}
        >
          <option value="">{id === 'gemini' ? 'Default - Gemini Neon (Medium)' : 'CLI default'}</option>
          {list.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
              {m.credits ? ' (usage credits)' : ''}
            </option>
          ))}
          <option value="custom">Custom model ID...</option>
        </select>
        {levels.length > 0 && (
          <select
            aria-label={name + ' effort'}
            value={effort}
            onChange={(e) => change(value, e.target.value)}
          >
            <option value="">Default effort</option>
            {levels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        )}
      </div>
      {custom && (
        <input
          className="customModel"
          aria-label={name + ' custom model ID'}
          value={value}
          placeholder="Enter model ID"
          onChange={(e) => change(e.target.value.trim(), effort)}
        />
      )}
      {current?.info && <small className={current.credits ? 'warning' : ''}>{current.info}</small>}
      {!list.length && <small>List unavailable. Use the default or enter a custom ID.</small>}
    </>
  );
}
