import HubTabs from '../../components/layout/HubTabs.jsx';
import HubHeading from '../../components/layout/HubHeading.jsx';
import { useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Armchair, Briefcase, DoorOpen, LifeBuoy, Wrench, FilePenLine, FileText, FolderCheck, Gauge, Laptop, Sparkles, Megaphone, Network, Settings2, UserCog, UsersRound, IdCard, DoorClosed } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { allowed, isAdminUser } from '../../lib/access.js';
import PeopleListPage from './PeopleListPage.jsx';
import OrgChartPage from '../orgChart/OrgChartPage.jsx';
import UsersPage from '../users/UsersPage.jsx';
import HrSettingsPage from './HrSettingsPage.jsx';
import AssetsPage from './AssetsPage.jsx';
import CapacityPage from './CapacityPage.jsx';
import PoliciesPage from './PoliciesPage.jsx';
import LettersPage from './LettersPage.jsx';
import DocumentsPage from '../documents/DocumentsPage.jsx';
import SeatingPage from './SeatingPage.jsx';
import MeetingRoomsPage from './MeetingRoomsPage.jsx';
import { AssetRequestsPage, MyAssetsPage } from './AssetTicketsPage.jsx';
import AnnouncementsCard from '../dashboard/AnnouncementsCard.jsx';
import EmployeeProjectsPage from './EmployeeProjectsPage.jsx';
import IdCardsPage from './IdCardsPage.jsx';
import DoorAccessPage from './DoorAccessPage.jsx';
import SubscriptionsPage from './SubscriptionsPage.jsx';
import MySubscriptionsPage from './MySubscriptionsPage.jsx';

const BASE_TABS = [
  { key: 'directory', label: 'Directory', icon: UsersRound, need: 'basic.people_directory' },
  { key: 'org-chart', label: 'Org Chart', icon: Network, need: 'basic.org_chart' },
  { key: 'policies', label: 'Policies', icon: FileText, need: 'basic.policies' },
  // Book a meeting room of your office (everyone); HR settings add and change the rooms.
  { key: 'rooms', label: 'Meeting rooms', icon: DoorOpen, need: 'basic.home' },
  // The assets issued to you; raise a ticket for a new asset or a problem with one (everyone).
  { key: 'my-assets', label: 'My assets', icon: LifeBuoy, need: 'basic.home' },
  // The AI / tool subscriptions you use, and a request for a new one (everyone).
  { key: 'my-subscriptions', label: 'My subscriptions', icon: Sparkles, need: 'basic.home' },
];
const ADMIN_TABS = [
  { key: 'capacity', label: 'Capacity & Allocation', icon: Gauge, need: 'allocations.view' },
  { key: 'users', label: 'Users', icon: UserCog, need: 'users.view' },
  { key: 'assets', label: 'Assets', icon: Laptop, need: 'assets.view' },
  // AI / tool subscriptions (Claude, Cursor, ...): categories, slots, who uses each, dates, reimbursement, and the requests to approve.
  { key: 'subscriptions', label: 'Subscriptions', icon: Sparkles, need: 'assets.view' },
  // Tickets employees raised for a new asset or a problem; whoever edits assets works them.
  { key: 'asset-requests', label: 'Asset requests', icon: Wrench, need: 'assets.update' },
  { key: 'letters', label: 'Letters', icon: FilePenLine, need: 'letters.view' },
  // What is on file for clients, vendors and employees (a ? where it is missing), documents to sign, storage.
  { key: 'documents', label: 'Documents', icon: FolderCheck, need: ['documents.view', 'documents.sign'] },
  // Desks of each office, who sits where, who is in today, room for hiring.
  { key: 'seating', label: 'Seating', icon: Armchair, need: ['people.view', 'hr_settings.view'] },
  // ID cards of employees, contractors and staff, office by office.
  { key: 'id-cards', label: 'ID cards', icon: IdCard, need: 'people.update' },
  { key: 'door-access', label: 'Door access', icon: DoorClosed, need: 'people.update' },
  { key: 'hr-settings', label: 'HR Settings', icon: Settings2, need: 'hr_settings.view' },
];

// Birthdays and work anniversaries: for everyone, last tab (next to HR Settings).
// One line under the tab bar for the open tab. Tabs that already draw their own heading are listed in SELF_HEADED.
const TAB_HELP = {
  directory: 'Everyone in the company: search, filter and open a profile.',
  'org-chart': 'Reporting lines and team structure.',
  capacity: 'Who is allocated to which project, and how much capacity is free.',
  users: 'Sign-in accounts, roles and access.',
  assets: 'Laptops and other company assets issued to employees.',
  'my-assets': 'The assets issued to you. Raise a ticket to request a new asset or report a problem with one you hold, and follow it here.',
  subscriptions: 'AI and tool subscriptions (Claude, Cursor and others): how many slots, who uses each, when it runs out, who paid and whether it was reimbursed. Employees ask for one here and HR approves.',
  'my-subscriptions': 'The AI and tool subscriptions you use, with their dates and your reimbursement. Request a new one for approval.',
  'asset-requests': 'Tickets employees raised for a new asset or a problem with one: set them in progress, resolved or rejected with a note the employee sees.',
  letters: 'Offer, appointment and other HR letters.',
  documents: 'Agreements and other documents on file for every client, vendor and employee, documents to sign, and storage.',
  rooms: 'Meeting rooms of each office: see who has booked them when, book a free slot and cancel your own booking.',
  'id-cards': 'Identity cards of employees, contractors and staff for each office: add photos and details, then print or save as PDF.',
  'door-access': 'The entry and exit doors of each office and who may use them.',
  seating: 'Desks and cabins of each office: who sits where, who is in today, free places and the room left for hiring.',
  'employee-projects': 'Which employee is on which project, since when and until when, with their team and department. View only: no salary, cost, billing or profit.',
  'hr-settings': 'Holiday calendars and other HR configuration.',
};
const SELF_HEADED = new Set(['policies', 'announcements']);
// A view-only register of who is on which project (no money). Shown to admins and the people an admin lets view it; the server decides.
const EMPLOYEE_PROJECTS_TAB = { key: 'employee-projects', label: 'Employee projects', icon: Briefcase };
const ANNOUNCEMENTS_TAB = { key: 'announcements', label: 'Announcements', icon: Megaphone, need: 'basic.home' };

function AnnouncementsSection() {
  const [days, setDays] = useState(14);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm text-tertiary-600">
        Show the next
        <select aria-label="Days ahead" className="rounded-lg border border-tertiary-200 px-2 py-1 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[14, 30, 60].map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>
      </div>
      <AnnouncementsCard key={days} days={days} showEmpty />
    </div>
  );
}

/**
 * People Hub: Directory + Org Chart + Users + Assets + HR Settings under one sidebar
 * entry, so a new HR sub-module doesn't mean a new row in the sidebar.
 */
export default function PeopleHubPage() {
  const { user, isGroupSuperadmin } = useAuth();
  // everyone except the group superadmin gets the refreshed look; the superadmin keeps the original one
  const modern = !isGroupSuperadmin;
  const isAdmin = isAdminUser(user);
  // A tab shows only when the person has View on it (a company on permissions); elsewhere the admin role decides, as before.
  // Employee projects opens only for the admins and the people an admin named; the server says whether this person is one of them.
  const [projectsMeta, setProjectsMeta] = useState(null);
  useEffect(() => {
    apiClient.get('/employee-projects/meta').then(({ data }) => setProjectsMeta(data.data)).catch(() => setProjectsMeta(null));
  }, []);
  const showProjects = Boolean(projectsMeta?.can_view);
  const tabs = [...BASE_TABS.filter((t) => allowed(user, t.need, true)), ...ADMIN_TABS.filter((t) => allowed(user, t.need, isAdmin)), ...(showProjects ? [EMPLOYEE_PROJECTS_TAB] : []), ...(allowed(user, ANNOUNCEMENTS_TAB.need, true) ? [ANNOUNCEMENTS_TAB] : [])];
  const [params, setParams] = useSearchParams();
  // An admin who sees Subscriptions has My subscriptions inside it, so it is not a tab of its own for them.
  const hasSubscriptions = tabs.some((t) => t.key === 'subscriptions');
  const mineAt = tabs.findIndex((t) => t.key === 'my-subscriptions');
  if (hasSubscriptions && mineAt >= 0) tabs.splice(mineAt, 1);
  const requested = (params.get('section') === 'my-subscriptions' && hasSubscriptions ? 'subscriptions' : params.get('section')) || 'directory';
  const section = tabs.some((t) => t.key === requested) ? requested : (tabs[0]?.key || 'directory');

  return (
    <div className={`space-y-4 ${modern ? 'ta-modern' : ''}`}>
      <HubTabs tabs={tabs} value={section} onSelect={(key) => setParams({ section: key })} modern={modern} />
      <HubHeading tabs={tabs} section={section} help={TAB_HELP} skip={SELF_HEADED} />
      {section === 'directory' && <PeopleListPage />}
      {section === 'org-chart' && <OrgChartPage />}
      {section === 'policies' && <PoliciesPage />}
      {section === 'announcements' && <AnnouncementsSection />}
      {section === 'capacity' && tabs.some((t) => t.key === 'capacity') && <CapacityPage />}
      {section === 'users' && tabs.some((t) => t.key === 'users') && <UsersPage />}
      {section === 'assets' && tabs.some((t) => t.key === 'assets') && <AssetsPage />}
      {section === 'letters' && tabs.some((t) => t.key === 'letters') && <LettersPage />}
      {section === 'documents' && tabs.some((t) => t.key === 'documents') && <DocumentsPage />}
      {section === 'rooms' && <MeetingRoomsPage />}
      {section === 'my-assets' && <MyAssetsPage />}
      {section === 'my-subscriptions' && <MySubscriptionsPage />}
      {section === 'subscriptions' && tabs.some((t) => t.key === 'subscriptions') && <SubscriptionsPage />}
      {section === 'asset-requests' && tabs.some((t) => t.key === 'asset-requests') && <AssetRequestsPage />}
      {section === 'employee-projects' && showProjects && <EmployeeProjectsPage />}
      {section === 'id-cards' && tabs.some((t) => t.key === 'id-cards') && <IdCardsPage />}
      {section === 'door-access' && tabs.some((t) => t.key === 'door-access') && <DoorAccessPage />}
      {section === 'seating' && tabs.some((t) => t.key === 'seating') && <SeatingPage />}
      {section === 'hr-settings' && tabs.some((t) => t.key === 'hr-settings') && <HrSettingsPage />}
    </div>
  );
}
