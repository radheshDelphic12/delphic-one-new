import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Banknote, Briefcase, CalendarCheck, CalendarClock, CheckCircle2, ClipboardCheck, FileText, FolderKanban, Home, Network, Receipt, Send, UserCheck, UserX, Users } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import KpiCard from '../../components/ui/KpiCard.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import DashCard, { DashCardHeader } from './DashCard.jsx';
import { DashboardHero } from './HeroBanner.jsx';
import CelebrationBadge from './CelebrationBadge.jsx';
import AnnouncementsCard from './AnnouncementsCard.jsx';
import MyTeamsCard from './MyTeamsCard.jsx';
import BenchCard from './BenchCard.jsx';
import TeamAllocationCard from './TeamAllocationCard.jsx';
import LeaveBalancesPanel from '../leave/LeaveBalancesPanel.jsx';
import { DashboardCheckinCard } from '../time/LocationCheckinTab.jsx';
import SpeakUpDashboardCard from '../speakup/SpeakUpDashboardCard.jsx';

// The home of an admin and of the group super admin in Delphic Global. Every figure is read from the same request as the screen it
// links to (leave, expense and timesheet approvals, Finance > Projects and Invoicing, Team availability, the group overview), so the
// two always agree. Every number goes straight to its screen, already filtered to what was counted. A block the person may not read, or that fails to load, is left out; it never shows a made-up zero.

/** null = still loading, undefined = not available. */
function useData(path, params, pick = (body) => body.data) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    let live = true;
    if (!path) return undefined;
    apiClient.get(path, { params }).then(({ data }) => { if (live) setValue(pick(data)); }).catch(() => { if (live) setValue(undefined); });
    return () => { live = false; };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return value;
}

const money = (n, currency = 'INR') => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(n || 0));
const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** The start of this month in India, as the server counts it (the closures link filters by it). */
function istMonthStart() {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60 * 1000).toISOString();
}

function Block({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="font-heading text-sm font-semibold uppercase tracking-wide text-tertiary-500">{title}</h2>
      {children}
    </section>
  );
}

/** A KPI tile that waits for its number and disappears when it cannot be read. */
function Tile({ value, ...props }) {
  if (value === undefined) return null;
  if (value === null) return <Skeleton className="h-28" rounded="xl" />;
  return <KpiCard value={value} {...props} />;
}

const grid = 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5';

function ProjectList({ title, hint, state, rows, note }) {
  return (
    <DashCard>
      <DashCardHeader icon={FolderKanban} title={title} hint={hint}>
        <Link to={`/finance?section=projects&contract=${state}`} className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline">Open projects <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
      </DashCardHeader>
      <ul className="max-h-72 divide-y divide-tertiary-100 overflow-y-auto">
        {rows.map((p) => (
          <li key={p.id}>
            <Link to={`/finance?section=projects&project=${p.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm hover:bg-tertiary-50">
            <span className="min-w-0">
              <span className="block truncate font-medium text-tertiary-900">{p.project_name}</span>
              <span className="block truncate text-xs text-tertiary-500">{p.client_name || 'No client'}</span>
            </span>
            <span className="shrink-0 text-xs text-tertiary-600">{note(p)}</span>
            </Link>
          </li>
        ))}
        {rows.length === 0 && <li className="px-5 py-6 text-center text-sm text-tertiary-500">Nothing here right now.</li>}
      </ul>
    </DashCard>
  );
}

function GroupSummary() {
  const data = useData('/super-dashboard/group/overview', undefined);
  if (data === undefined) return null;
  const t = data?.totals;
  const cur = t?.currency || 'INR';
  const live = (data?.companies || []).filter((c) => !c.coming_soon && c.has_data);
  return (
    <Block title="Group (last 12 months)">
      {!t ? <Skeleton className="h-28" rounded="xl" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <KpiCard label="Group revenue" value={money(t.revenue, cur)} icon={Banknote} theme="blue" to="/group-overview" />
            <KpiCard label="Group expenses" value={money(t.expenses, cur)} icon={Receipt} theme="orange" to="/group-overview" />
            <KpiCard label="Group profit" value={money(t.profit, cur)} hint={t.margin_pct === null ? undefined : `${t.margin_pct}% margin`} icon={CheckCircle2} theme={t.profit < 0 ? 'red' : 'green'} to="/group-overview" />
            <KpiCard label="Companies" value={t.active_companies} hint={`${t.employees} employees · ${t.contractors} contractors`} icon={Network} theme="purple" to="/group-overview" />
          </div>
          {live.length > 0 && (
            <DashCard>
              <DashCardHeader icon={Network} title="By company" hint={t.mixed_currency ? 'Each company in its own currency' : 'Companies with figures'} />
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-canvas-muted text-xs uppercase tracking-wide text-tertiary-500">
                    <tr><th className="px-5 py-2 text-left">Company</th><th className="px-3 py-2 text-right">Revenue</th><th className="px-3 py-2 text-right">Expenses</th><th className="px-5 py-2 text-right">Profit</th></tr>
                  </thead>
                  <tbody>
                    {live.map((c) => (
                      <tr key={c.org.id} className="border-t border-tertiary-100 hover:bg-tertiary-50">
                        <td className="px-5 py-2 font-medium"><Link to="/group-overview" className="text-tertiary-900 hover:text-primary-700 hover:underline">{c.org.name}</Link></td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(c.totals.revenue, c.org.currency || 'INR')}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(c.totals.expenses, c.org.currency || 'INR')}</td>
                        <td className={`px-5 py-2 text-right font-medium tabular-nums ${c.totals.profit < 0 ? 'text-red-600' : 'text-tertiary-900'}`}>{money(c.totals.profit, c.org.currency || 'INR')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </DashCard>
          )}
        </>
      )}
    </Block>
  );
}

export default function AdminDashboardPage() {
  const { isGroupSuperadmin } = useAuth();
  const count = (body) => body.pagination?.total ?? (body.data || []).length;
  const leave = useData('/leave/requests', { status: 'pending', limit: 1 }, count);
  const claims = useData('/expenses/claims/approvals', undefined, (b) => (b.data || []).length);
  const sheets = useData('/timesheets/approvals/pending', undefined, (b) => (b.data?.entries?.length || 0) + (b.data?.regularizations?.length || 0) + (b.data?.overtime?.length || 0));
  const team = useData('/attendance-dashboard/team-status', { scope: 'all' });
  const projects = useData('/billing/projects', undefined);
  const invoices = useData('/billing/invoices', undefined);
  const hiring = useData('/dashboard/summary', undefined);

  const inState = (...states) => (projects || []).filter((p) => states.includes(p.contract?.state));
  const projectCount = (...states) => (projects ? inState(...states).length : projects);
  const contractValue = projects ? projects.reduce((sum, p) => sum + (p.this_month?.amount_inr || 0), 0) : projects;

  // Unpaid sent invoices, per currency: currencies are never added together.
  const open = (invoices || []).filter((i) => i.status === 'sent' && i.payment_status !== 'paid');
  const receivable = Object.entries(open.reduce((m, i) => ({ ...m, [i.currency]: (m[i.currency] || 0) + Number(i.pending_amount || 0) }), {}))
    .sort((a, b) => (a[0] === 'INR' ? -1 : b[0] === 'INR' ? 1 : a[0].localeCompare(b[0])));
  const overdue = invoices ? open.filter((i) => i.overdue).length : invoices;

  const people = (...keys) => (team ? keys.reduce((n, k) => n + (team.summary?.[k] || 0), 0) : team);

  // Each number's own screen, filtered to what was counted.
  const projectsAt = (states) => `/finance?section=projects&contract=${states}`;
  const teamAt = (statuses) => `/attendance?section=team-availability&scope=all&status=${statuses}`;
  const [monthStart] = useState(istMonthStart);

  return (
    <div className="space-y-6" data-testid="admin-dashboard">
      <DashboardHero
        below={(
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <DashboardCheckinCard className="h-full xl:col-span-2" />
            <SpeakUpDashboardCard className="h-full" />
          </div>
        )}
      />
      <CelebrationBadge variant="section" />

      <Block title="Waiting for action">
        <div className={grid}>
          <Tile label="Leave requests" value={leave} hint="pending approval" icon={CalendarCheck} theme="orange" to="/attendance?section=leave&tab=team&status=pending" />
          <Tile label="Expense claims" value={claims} hint="waiting for your decision" icon={Receipt} theme="orange" to="/finance?section=expenses&view=approvals" />
          <Tile label="Timesheets" value={sheets} hint="entries, regularization and OT" icon={ClipboardCheck} theme="orange" to="/attendance?section=approvals" />
          <Tile label="Handover pending" value={projectCount('completed')} hint="completed projects" icon={FolderKanban} theme="purple" to={projectsAt('completed')} />
          <Tile label="Overdue invoices" value={overdue} hint="past the due date" icon={AlertTriangle} theme="red" to="/finance?section=invoicing&collect=overdue" />
        </div>
      </Block>

      {team !== undefined && (
        <Block title="Team today">
          <div className={grid}>
            <Tile label="Present" value={people('present', 'site', 'half_day')} hint="office, site or half day" icon={UserCheck} theme="green" to={teamAt('present,site,half_day')} />
            <Tile label="Working remotely" value={people('remote')} icon={Home} theme="cyan" to={teamAt('remote')} />
            <Tile label="On leave" value={people('leave')} icon={CalendarClock} theme="purple" to={teamAt('leave')} />
            <Tile label="Not in yet" value={people('pending', 'wfh_pending', 'unavailable')} hint="not marked so far" icon={UserX} theme="red" to={teamAt('pending,wfh_pending,unavailable')} />
            <Tile label="Employees" value={team ? team.people.length : team} hint="contractors not counted" icon={Users} theme="blue" to="/people?userType=full_time_employee" />
          </div>
        </Block>
      )}

      {projects !== undefined && (
        <Block title="Projects and money">
          <div className={grid}>
            <Tile label="Running" value={projectCount('running', 'about_to_end')} hint="projects" icon={FolderKanban} theme="green" to={projectsAt('running,about_to_end')} />
            <Tile label="About to end" value={projectCount('about_to_end')} hint="within 30 days" icon={AlertTriangle} theme="orange" to={projectsAt('about_to_end')} />
            <Tile label="Handover done" value={projectCount('handover_completed')} hint="closed projects" icon={CheckCircle2} theme="blue" to={projectsAt('handover_completed')} />
            <Tile label="Contract value" value={projects ? money(contractValue) : projects} hint="this month, INR" icon={Banknote} theme="purple" to="/finance?section=projects" />
            <Tile label="To be received" value={invoices ? money(receivable[0]?.[1] || 0, receivable[0]?.[0] || 'INR') : invoices} hint={receivable.length > 1 ? receivable.slice(1).map(([c, v]) => money(v, c)).join(' · ') : 'unpaid invoices'} icon={FileText} theme="cyan" to="/finance?section=invoicing&collect=outstanding" />
          </div>
          {projects && (
            <div className="grid gap-4 xl:grid-cols-2">
              <ProjectList title="Ending soon" hint="within the next 30 days" state="about_to_end" rows={inState('about_to_end').sort((a, b) => (a.contract.days_left ?? 0) - (b.contract.days_left ?? 0))} note={(p) => `${day(p.agreement_end_date)} · ${p.contract.days_left}d left`} />
              <ProjectList title="Completed, handover pending" hint="mark Handover Completed in Projects" state="completed" rows={inState('completed')} note={(p) => (p.agreement_end_date ? `ended ${day(p.agreement_end_date)}` : 'marked completed')} />
            </div>
          )}
        </Block>
      )}

      {hiring !== undefined && (
        <Block title="Hiring">
          <div className={grid}>
            <Tile label="Open requirements" value={hiring ? hiring.requirements_open : hiring} icon={Briefcase} theme="blue" to="/requirements?status=open" />
            <Tile label="Active submissions" value={hiring ? hiring.submissions_active : hiring} icon={Send} theme="cyan" to="/submissions?stage=sourced,internal_screening,submitted_to_client,interview_scheduled,interview_result,offer_sent,bgv" />
            <Tile label="Interviews" value={hiring ? hiring.interviews_scheduled_this_week : hiring} hint="this week" icon={CalendarClock} theme="purple" to="/calendar" />
            <Tile label="Closures" value={hiring ? hiring.closures_this_month : hiring} hint="this month" icon={CheckCircle2} theme="green" to={`/submissions?stage=closed&closed_from=${encodeURIComponent(monthStart)}`} />
            <Tile label="Active clients" value={hiring ? hiring.clients_active : hiring} icon={Users} theme="orange" to="/accounts?type=client&stage=active" />
          </div>
        </Block>
      )}

      {isGroupSuperadmin && <GroupSummary />}

      <div className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-3">
        <MyTeamsCard className="xl:col-span-2" />
        <AnnouncementsCard showEmpty />
      </div>
      <BenchCard />
      <TeamAllocationCard />
      <LeaveBalancesPanel compact />
    </div>
  );
}
