import { useMemo } from 'react';
import { LINK_KINDS } from '../../lib/escalations.js';
import SearchableSelect from '../../components/ui/SearchableSelect.jsx';

const NAME = { client: 'Client', project: 'Project', contract: 'Contract', resource: 'Resource' };

/** The clients, projects, contracts and resources that escalations are linked to (from the live list), as four pick lists. value = { client, project, contract, resource } (an id or ''). */
export default function LinkFilters({ rows, value, onChange }) {
  const options = useMemo(() => {
    const found = Object.fromEntries(LINK_KINDS.map((k) => [k, new Map()]));
    for (const r of rows) for (const l of r.links || []) found[l.kind]?.set(l.id, l.label);
    return Object.fromEntries(LINK_KINDS.map((k) => [k, [...found[k]].map(([id, label]) => ({ value: id, label })).sort((a, b) => a.label.localeCompare(b.label))]));
  }, [rows]);
  return (
    <>
      {LINK_KINDS.filter((k) => options[k].length || value[k]).map((k) => (
        <div key={k} className="w-44">
          <SearchableSelect value={value[k] || ''} onChange={(v) => onChange({ ...value, [k]: v })} options={options[k]} allowClear placeholder={`All ${NAME[k].toLowerCase()}s`} ariaLabel={NAME[k]} />
        </div>
      ))}
    </>
  );
}

export const NO_LINK_FILTER = { client: '', project: '', contract: '', resource: '' };
export const matchesLinks = (row, value) => LINK_KINDS.every((k) => !value[k] || (row.links || []).some((l) => l.kind === k && l.id === value[k]));
