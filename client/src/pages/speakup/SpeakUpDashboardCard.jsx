import { Link } from 'react-router-dom';
import { Megaphone } from 'lucide-react';
import { useAuth } from '../../lib/authContext.jsx';
import { useSpeakUpSummary } from './speakUp.js';
import DashCard, { DashCardHeader } from '../dashboard/DashCard.jsx';

const Chip = ({ to, count, label, tone }) => (
  <Link to={to} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${tone}`}>
    <span className="text-sm font-semibold tabular-nums">{count}</span> {label}
  </Link>
);

/**
 * The Speak Up card on the dashboard: raise a complaint in confidence, see how many of mine are open, and (for handlers) what is
 * waiting. Hidden for everyone while the module is off; an admin sees a nudge to switch it on.
 */
export default function SpeakUpDashboardCard({ className = '' }) {
  const { user } = useAuth();
  const isMaster = Boolean(user?.active_org?.is_master_workspace);
  const summary = useSpeakUpSummary(isMaster, user?.active_org?.id);
  if (!isMaster || !summary) return null;
  if (!summary.enabled && !summary.can_manage) return null;

  return (
    <DashCard id="speak-up" testId="speakup-card" className={className}>
      <DashCardHeader tone="rose" icon={Megaphone} title="Speak Up" hint="Confidential reporting" />
      <div className="flex flex-1 flex-col gap-4 px-5 py-4">
        <p className="text-sm leading-relaxed text-tertiary-600">{summary.enabled ? 'Something wrong at work? Raise it in confidence, or anonymously. Only the people who handle it will see it.' : 'It is switched off. Set the handlers for each category, then switch it on.'}</p>
      {summary.enabled && (summary.my_open > 0 || summary.handling) && (
        <div className="flex flex-wrap gap-2">
          {summary.my_open > 0 && <Chip to="/speak-up?tab=mine" count={summary.my_open} label={summary.my_open === 1 ? 'of my complaints is open' : 'of my complaints are open'} tone="bg-primary-50 text-primary-700" />}
          {summary.handling && <Chip to="/speak-up?tab=inbox&filter=new" count={summary.handling.new} label="new to handle" tone="bg-blue-50 text-blue-700" />}
          {summary.handling && summary.handling.open > 0 && <Chip to="/speak-up?tab=inbox" count={summary.handling.open} label="open" tone="bg-tertiary-100 text-tertiary-700" />}
          {summary.handling && summary.handling.overdue > 0 && <Chip to="/speak-up?tab=inbox&filter=overdue" count={summary.handling.overdue} label="overdue" tone="bg-red-50 text-red-700" />}
        </div>
      )}
        <div className="mt-auto">
          {summary.enabled
            ? <Link to="/speak-up?tab=raise" className="btn-secondary flex w-full justify-center text-sm">Raise a complaint</Link>
            : <Link to="/speak-up?tab=settings" className="btn-secondary flex w-full justify-center text-sm">Open settings</Link>}
        </div>
      </div>
    </DashCard>
  );
}
