import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { CATEGORY_ICON, CATEGORY_LABEL } from '../../lib/skillsCatalog.js';
import { canonicalSkill, skillKey, useSkillCatalog } from '../../lib/skillNames.js';

const MAX_SUGGESTIONS = 8;

/**
 * Searchable, chip-based multi-select for skills/tech stack. Suggests from
 * the standard list (served by the backend, with a category icon) and finds a
 * name by its other spellings too ("dotnet", "ror", "genai"). What is typed is
 * always saved under its standard name, so "python" and "PYTHON" can never
 * become two entries; a name not on the list can still be added, tidied.
 *
 * Args:
 *   value: string[] currently selected skills.
 *   onChange: called with the next string[].
 */
export default function SkillPicker({ value = [], onChange, placeholder = 'Search or type a skill…' }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const catalog = useSkillCatalog();
  const selectedKeys = useMemo(() => new Set(value.map(skillKey)), [value]);

  const suggestions = useMemo(() => {
    const q = skillKey(query);
    if (!q) return [];
    const rank = (skill) => (skillKey(skill.label).startsWith(q) ? 0 : (skill.aliases || []).some((a) => skillKey(a).startsWith(q)) ? 1 : 2);
    return catalog
      .filter((skill) => !selectedKeys.has(skillKey(skill.label)) && (skillKey(skill.label).includes(q) || (skill.aliases || []).some((a) => skillKey(a).includes(q))))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, MAX_SUGGESTIONS);
  }, [query, selectedKeys, catalog]);

  const typed = canonicalSkill(query, catalog);
  // typed text that is one of the standard names (by any spelling) is offered as that name, not as a new one
  const showCustomOption = query.trim().length > 0 && !typed.known && !selectedKeys.has(skillKey(typed.label));

  function addSkill(label) {
    const { label: standard } = canonicalSkill(label, catalog);
    if (!standard || selectedKeys.has(skillKey(standard))) { setQuery(''); return; }
    onChange([...value, standard]);
    setQuery('');
  }

  function removeSkill(label) {
    onChange(value.filter((v) => v !== label));
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (suggestions[0]) addSkill(suggestions[0].label);
      else if (query.trim()) addSkill(query);
    } else if (event.key === 'Backspace' && !query && value.length > 0) {
      removeSkill(value[value.length - 1]);
    }
  }

  return (
    <div className="relative">
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((skill) => {
            const catalogEntry = catalog.find((s) => skillKey(s.label) === skillKey(skill));
            const Icon = CATEGORY_ICON[catalogEntry?.category] || CATEGORY_ICON.other;
            return (
              <span
                key={skill}
                className="inline-flex items-center gap-1 rounded-full bg-primary-50 py-0.5 pl-2 pr-1 text-xs text-primary-700"
              >
                <Icon className="h-3 w-3" />
                {skill}
                <button
                  type="button"
                  onClick={() => removeSkill(skill)}
                  aria-label={`Remove ${skill}`}
                  className="rounded-full p-0.5 text-primary-500 hover:bg-primary-100 hover:text-primary-800"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="w-full rounded border border-tertiary-200 bg-white px-2 py-1.5 text-sm text-tertiary-900"
      />
      {open && query.trim() && (suggestions.length > 0 || showCustomOption) && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border bg-white shadow-drawer">
          {suggestions.map((skill) => {
            const Icon = CATEGORY_ICON[skill.category] || CATEGORY_ICON.other;
            return (
              <li key={skill.label}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addSkill(skill.label)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-primary-50"
                >
                  <Icon className="h-3.5 w-3.5 text-tertiary-400" />
                  <span className="text-tertiary-900">{skill.label}</span>
                  <span className="ml-auto text-xs text-tertiary-400">{CATEGORY_LABEL[skill.category]}</span>
                </button>
              </li>
            );
          })}
          {showCustomOption && (
            <li>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addSkill(query)}
                className="flex w-full items-center gap-2 border-t px-3 py-1.5 text-left text-sm text-tertiary-600 hover:bg-primary-50"
              >
                Add as a new tech stack: <span className="font-medium text-tertiary-900">&ldquo;{typed.label}&rdquo;</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
