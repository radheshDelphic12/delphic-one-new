/**
 * The hiring plan under a seating map: team by team, who works at this office now, who is joining and the positions open here.
 * Open positions are set per office in People > HR Settings > Teams.
 */
export default function HiringPlanTable({ plan, office }) {
  if (!plan || (!plan.teams.length && !plan.unplaced_open)) return null;
  const people = (list) => (list.length ? <><span className="font-semibold tabular-nums">{list.length}</span><span className="block text-xs text-tertiary-500">{list.join(', ')}</span></> : <span className="text-tertiary-400">0</span>);
  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="hiring-plan">
      <h3 className="text-sm font-semibold text-tertiary-900">Hiring plan for {office}</h3>
      <p className="text-xs text-tertiary-500">Current employees, people joining and open positions of each team at this office. Set open positions by office in People &gt; HR Settings &gt; Teams.</p>
      {plan.teams.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead><tr className="border-b border-tertiary-100 text-xs text-tertiary-500"><th className="py-1.5 pr-3 font-medium">Team</th><th className="py-1.5 pr-3 font-medium">Current employees</th><th className="py-1.5 pr-3 font-medium">Joining soon</th><th className="py-1.5 pr-3 font-medium">Open positions</th><th className="py-1.5 font-medium">Planned strength</th></tr></thead>
            <tbody className="divide-y divide-tertiary-50 align-top">
              {plan.teams.map((r) => (
                <tr key={r.team_id || 'none'}>
                  <td className="py-1.5 pr-3 font-medium text-tertiary-900">{r.team}</td>
                  <td className="py-1.5 pr-3">{people(r.current)}</td>
                  <td className="py-1.5 pr-3">{people(r.joining)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{r.open}</td>
                  <td className="py-1.5 tabular-nums">{r.current.length + r.joining.length + r.open}</td>
                </tr>
              ))}
              <tr className="border-t border-tertiary-200 font-semibold tabular-nums"><td className="py-1.5 pr-3">Total</td><td className="py-1.5 pr-3">{plan.current}</td><td className="py-1.5 pr-3">{plan.joining}</td><td className="py-1.5 pr-3">{plan.open}</td><td className="py-1.5">{plan.current + plan.joining + plan.open}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      {plan.unplaced_open > 0 && <p className="mt-2 text-xs text-amber-700">{plan.unplaced_open} open position{plan.unplaced_open === 1 ? ' has' : 's have'} no office yet: {plan.unplaced.map((u) => `${u.team} ${u.open}`).join(', ')}.</p>}
    </section>
  );
}
