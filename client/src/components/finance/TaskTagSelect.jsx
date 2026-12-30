import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import SearchableSelect from '../ui/SearchableSelect.jsx';

/**
 * "Task" picker on a timesheet log. Shows only for projects linked to a Project Management project,
 * listing that project's tasks; tagging is optional.
 */
export default function TaskTagSelect({ accountId, date, value, onChange, className = '', labelClass = '' }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    setData(null);
    if (!accountId) return undefined;
    let alive = true;
    apiClient
      .get('/timesheets/tasks-for-project', { params: { account_id: accountId, ...(date ? { date } : {}) } })
      .then(({ data: body }) => { if (alive) setData(body.data); })
      .catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [accountId, date]);

  if (!data?.linked) return null;
  const options = data.tasks.map((t) => ({ value: t.id, label: `#${t.number} ${t.title}`, hint: t.mine ? `${t.status} · assigned to you` : t.status }));
  return (
    <div className={className} data-testid="task-tag">
      <span className={labelClass}>Task ({data.project.code}, optional)</span>
      {options.length === 0
        ? <p className="text-xs text-tertiary-500">No tasks in {data.project.name} yet. They are added under Project Management.</p>
        : <SearchableSelect value={value} onChange={onChange} options={options} allowClear placeholder="Which task are these hours for?" searchPlaceholder="Search tasks…" ariaLabel="Task" />}
    </div>
  );
}
