import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlarmClockPlus, CalendarCheck, CalendarClock, CalendarDays, ClipboardCheck, ClipboardList, CalendarRange, ListChecks, LogIn, MapPin, UserCheck, Lock, Users, FileClock, MessagesSquare } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed, isAdminUser } from '../../lib/access.js';
import AttendancePage from '../attendance/AttendancePage.jsx';
import LeavePage from '../leave/LeavePage.jsx';
import ApprovalsTab from './ApprovalsTab.jsx';
import AttendanceDashboard from './AttendanceDashboard.jsx';
import TeamAvailability from './TeamAvailability.jsx';
import TeamFeedbackPage from '../teamFeedback/TeamFeedbackPage.jsx';
import LocationCheckinTab from './LocationCheckinTab.jsx';
import ContractorCheckinTab from './ContractorCheckinTab.jsx';
import ItTimesheetAdminView from './ItTimesheetAdminView.jsx';
import ItTimesheetPage from './ItTimesheetPage.jsx';
import MyHolidaysTab from './MyHolidaysTab.jsx';
import OvertimeTicketsTab from './OvertimeTicketsTab.jsx';
// Hidden on request – may be re-enabled later (see the 'dashboard' tab below).
// import TimesheetDashboard from './TimesheetDashboard.jsx';
import ProjectCalendarDashboard from './ProjectCalendarDashboard.jsx';
import ProjectTeamTimesheet from './ProjectTeamTimesheet.jsx';
import MyDeployments, { useDeploymentAccess } from './MyDeployments.jsx';
import TimesheetLocksTab from './TimesheetLocksTab.jsx';
import RegularizationAdminTab from './RegularizationAdminTab.jsx';
import TimesheetGapsTab from './TimesheetGapsTab.jsx';
import HubTabs from '../../components/layout/HubTabs.jsx';
import HubHeading from '../../components/layout/HubHeading.jsx';

const BASE_TABS = [
  { key: 'attendance', label: 'Attendance', icon: CalendarClock, need: 'basic.attendance' },
  { key: 'leave', label: 'Leave', icon: CalendarCheck, need: 'basic.leave' },
  // Hidden on request – may be re-enabled later. Month view of every timesheet you may open, as a calendar (hours, attendance, leave, lock, approval per day).
  // { key: 'dashboard', label: 'Timesheet Dashboard', icon: LayoutDashboard },
  // Attendance only (no project hours): status, reporting office and office / home per day, plus leave balance.
  { key: 'attendance-dashboard', label: 'Attendance Dashboard', icon: UserCheck, need: ['basic.attendance', 'attendance_dashboard.view'] },
  // Everyone sees whether their manager, reports and teammates are in, remote or on leave today (status only).
  { key: 'team-availability', label: 'Team availability', icon: Users, need: 'basic.attendance' },
  // Every project as a month calendar: hours, tasks, leave, holidays.
  { key: 'project-calendar', label: 'Project Calendar', icon: CalendarRange, need: ['basic.timesheet', 'project_calendar.view'] },
  // Hours logged by everyone on a project you are assigned to (visibility only, no cap).
  { key: 'project-team', label: 'Project Team', icon: Users, need: ['basic.timesheet', 'project_team.view'] },
  // Everyone's own holiday calendar(s): standard + per-project (client) calendars.
  { key: 'holidays', label: 'Holiday Calendar', icon: CalendarDays, need: ['basic.attendance', 'holidays.view'] },
  // Overtime is a ticket the manager approves (people paid from attendance); managers and admins decide them here.
  { key: 'overtime', label: 'OT Tickets', icon: AlarmClockPlus, need: ['basic.timesheet', 'overtime.view'] },
];
// Where people check in from (office, home, away) and who is late: a separate record, never feeds attendance or pay. Delphic Global only.
// One line under the tab bar for tabs whose page draws no heading of its own.
const TAB_HELP = {
  'team-feedback': 'Give feedback about a colleague. Only the people the admin has chosen can read it, and the person it is about never sees it.',
  'contractor-checkin': 'In and out times of contractors. Separate from attendance and pay.',
};
// Feedback about a colleague, next to Team availability. Delphic Global only.
const TEAM_FEEDBACK_TAB = { key: 'team-feedback', label: 'Team feedback', icon: MessagesSquare, need: 'basic.team_feedback' };
const LOCATION_CHECKIN_TAB = { key: 'location-checkin', label: 'Workplace Check-in', icon: MapPin, need: 'basic.attendance' };
// Contractors' plain check-in / check-out (no location): report for HR / admin. Delphic Global only.
const CONTRACTOR_CHECKIN_TAB = { key: 'contractor-checkin', label: 'Contractor Check-in', icon: LogIn, need: 'basic.attendance' };
// IT staff log client project hours here. Non-IT logging is hidden until that flow is switched on.
const LOG_TAB = { key: 'log', label: 'Log time', icon: ListChecks, need: 'basic.timesheet' };
// Admin: the client project timesheet (IT and contractors).
const PROJECT_TIMESHEETS_TAB = { key: 'project-timesheets', label: 'Project Timesheets', icon: ClipboardList, need: 'timesheets.view' };
// Admin: approval chain settings, per-employee month timesheet locks (bulk) and the lock audit trail.
// Admin / Timesheets > View: the month in one table, per person and project, whose timesheet is not logged on which day.
const GAPS_TAB = { key: 'timesheet-gaps', label: 'Timesheet gaps', icon: ClipboardList, need: 'timesheets.view' };
const LOCKS_TAB = { key: 'locks', label: 'Attendance Locks', icon: Lock, need: 'timesheets.lock' };
// Admin: every employee's attendance and project-timesheet correction requests, to approve or reject.
const REGULARIZATION_TAB = { key: 'regularization', label: 'Regularization', icon: FileClock, need: ['regularization.view', 'regularization.approve'] };
// Reporting managers approve their direct reports' timesheets here. An admin gives the final approval on Project Timesheets.
const APPROVALS_TAB = { key: 'approvals', label: 'Approvals', icon: ClipboardCheck };
// People deployed at a client site log their days and expenses here; their managers and Finance act on deployment approvals and expenses.
const DEPLOYMENTS_TAB = { key: 'deployments', label: 'Client deployments', icon: MapPin };

/** Time & Attendance hub: Attendance + Leave + Timesheets (+ IT Timesheet — logging for IT staff, records view for admins — + Team Monitoring for admins) under one sidebar entry. */
export default function TimeAttendanceHubPage() {
  const { user, isGroupSuperadmin } = useAuth();
  const isAdmin = isAdminUser(user);
  // everyone except the group superadmin gets the refreshed look; the superadmin keeps the original one
  const modern = !isGroupSuperadmin;
  const isIt = user?.department?.name?.toLowerCase() === 'it';
  const [isApprover, setIsApprover] = useState(false);
  const deployments = useDeploymentAccess();
  useEffect(() => {
    apiClient.get('/timesheets/approvals/scope').then(({ data }) => setIsApprover(Boolean(data.data?.is_approver))).catch(() => setIsApprover(false));
  }, []);
  const [params, setParams] = useSearchParams();
  const requested = params.get('section') || 'attendance';
  // Tabs with a permission need are filtered by it; the approvals tab is gated by the API's reporting scope.
  const TABS = [
    ...BASE_TABS.slice(0, 2),
    ...(isIt ? [LOG_TAB] : []),
    ...BASE_TABS.slice(2, 4),
    ...(user?.active_org?.is_master_workspace ? [TEAM_FEEDBACK_TAB] : []),
    ...BASE_TABS.slice(4),
    // Employees check in from the dashboard; this tab is only the report / settings for those who manage it.
    ...(user?.active_org?.is_master_workspace && (allowed(user, 'location_checkin.view', isAdmin) || allowed(user, 'hr_settings.update', isAdmin)) ? [LOCATION_CHECKIN_TAB, CONTRACTOR_CHECKIN_TAB] : []),
    // Admins approve on Project Timesheets; the tab also opens for them from the dashboard's Timesheets number, which counts this queue.
    ...(isApprover && (!isAdmin || requested === 'approvals') ? [APPROVALS_TAB] : []),
    ...(deployments.any ? [DEPLOYMENTS_TAB] : []),
    ...[PROJECT_TIMESHEETS_TAB, GAPS_TAB, LOCKS_TAB, REGULARIZATION_TAB].filter((t) => allowed(user, t.need, isAdmin)),
  ].filter((t) => t.need == null || allowed(user, t.need, true));
  const has = (key) => TABS.some((t) => t.key === key);
  const section = TABS.some((t) => t.key === requested) ? requested : 'attendance';

  return (
    <div className={`space-y-4 ${modern ? 'ta-modern' : ''}`}>
      <HubTabs tabs={TABS} value={section} onSelect={(key) => setParams({ section: key })} modern={modern} />
      <HubHeading tabs={TABS} section={section} help={TAB_HELP} />
      {section === 'attendance' && <AttendancePage />}
      {section === 'leave' && <LeavePage />}
      {section === 'deployments' && has('deployments') && <MyDeployments />}
      {section === 'log' && isIt && (
        <div className="space-y-3">
          <p className="rounded-xl bg-primary-50 px-3 py-2 text-xs text-primary-800">Log hours against a project you are assigned to. These hours are for client billing. Your salary still comes from attendance.</p>
          <ItTimesheetPage />
        </div>
      )}
      {section === 'project-timesheets' && has('project-timesheets') && <ItTimesheetAdminView scope="it" />}
      {section === 'timesheet-gaps' && has('timesheet-gaps') && <TimesheetGapsTab />}
      {/* Hidden on request – may be re-enabled later. ?section=dashboard falls back to the default tab because the tab is not in TABS. */}
      {/* {section === 'dashboard' && <TimesheetDashboard />} */}
      {section === 'attendance-dashboard' && <AttendanceDashboard />}
      {section === 'team-availability' && <TeamAvailability />}
      {section === 'team-feedback' && has('team-feedback') && <TeamFeedbackPage />}
      {section === 'location-checkin' && has('location-checkin') && <LocationCheckinTab />}
      {section === 'contractor-checkin' && has('contractor-checkin') && <ContractorCheckinTab canEdit={allowed(user, 'hr_settings.update', isAdmin)} />}
      {section === 'project-calendar' && <ProjectCalendarDashboard />}
      {section === 'project-team' && <ProjectTeamTimesheet />}
      {section === 'holidays' && <MyHolidaysTab />}
      {section === 'overtime' && <OvertimeTicketsTab isAdmin={allowed(user, 'overtime.update', isAdmin)} />}
      {section === 'approvals' && isApprover && <ApprovalsTab />}
      {section === 'locks' && has('locks') && <TimesheetLocksTab />}
      {section === 'regularization' && has('regularization') && <RegularizationAdminTab />}
    </div>
  );
}
