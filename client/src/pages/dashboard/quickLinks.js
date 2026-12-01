import { Banknote, BarChart3, Briefcase, Building2, Clock, Columns3, Send, UserRound, Users, Wallet } from 'lucide-react';

// Every shortcut the home banner can offer, with the capability that also shows it in the sidebar and the module's own colour.
const LINKS = {
  accounts: { to: '/accounts', label: 'Accounts', description: 'Clients, contacts, and their owners.', icon: Building2, capability: 'viewPipeline', tint: 'bg-[#EEF2FF] text-[#4F46E5]', bar: 'bg-[#4F46E5]' },
  pipeline: { to: '/pipeline', label: 'Pipeline', description: 'Every opening, stage by stage.', icon: Columns3, capability: 'viewPipeline', tint: 'bg-[#F0F9FF] text-[#0284C7]', bar: 'bg-[#0284C7]' },
  requirements: { to: '/requirements', label: 'Requirements', description: 'Open jobs, owners, and status.', icon: Briefcase, capability: 'viewPipeline', tint: 'bg-[#FFF7ED] text-[#EA580C]', bar: 'bg-[#EA580C]' },
  profiles: { to: '/profiles', label: 'Profiles', description: 'Candidates, CVs, and their history.', icon: UserRound, capability: 'viewProfiles', tint: 'bg-[#FDF2F8] text-[#DB2777]', bar: 'bg-[#DB2777]' },
  submissions: { to: '/submissions', label: 'Submissions', description: 'Profiles sent and interview rounds.', icon: Send, capability: 'viewPipeline', tint: 'bg-[#F0FDFA] text-[#0D9488]', bar: 'bg-[#0D9488]' },
  reports: { to: '/reports', label: 'Reports', description: 'Monthly review, funnels, and trends.', icon: BarChart3, capability: 'viewReports', tint: 'bg-[#F5F3FF] text-[#7C3AED]', bar: 'bg-[#7C3AED]' },
  people: { to: '/people', label: 'People', description: 'Directory, org chart, and HR settings.', icon: Users, capability: 'viewPeople', tint: 'bg-[#EFF6FF] text-[#2563EB]', bar: 'bg-[#2563EB]' },
  attendance: { to: '/attendance', label: 'Time & Attendance', description: 'Attendance, leave, and timesheets.', icon: Clock, capability: 'viewAttendance', tint: 'bg-[#ECFDF5] text-[#059669]', bar: 'bg-[#059669]' },
  finance: { to: '/finance', label: 'Finance', description: 'Expenses, projects, and invoicing.', icon: Wallet, capability: 'viewExpenses', tint: 'bg-[#FFFBEB] text-[#D97706]', bar: 'bg-[#D97706]' },
  payroll: { to: '/payroll', label: 'Payroll', description: 'Salary structures, runs, and payslips.', icon: Banknote, capability: 'viewPayroll', tint: 'bg-[#F5F3FF] text-[#7C3AED]', bar: 'bg-[#7C3AED]' },
};

// What each panel reaches for first; the everyday HR modules fill any gap.
const ORDER = {
  sales: ['requirements', 'submissions', 'accounts', 'pipeline'],
  recruiter: ['requirements', 'profiles', 'submissions', 'pipeline'],
  bda: ['accounts', 'pipeline', 'requirements', 'reports'],
};
const EVERYDAY = ['people', 'attendance', 'finance', 'payroll'];

/**
 * The four shortcuts for a person's home banner, by their panel (role) and only to pages they can open (`can` is the same capability
 * check the sidebar uses). Recruitment pages are offered only in the master workspace, where they exist.
 */
export function quickLinksFor(user, can) {
  const isMaster = Boolean(user?.active_org?.is_master_workspace);
  const order = [...(ORDER[user?.role] || []), ...EVERYDAY];
  const picked = [];
  for (const key of order) {
    const link = LINKS[key];
    if (picked.includes(link) || (!isMaster && !EVERYDAY.includes(key))) continue;
    if (link.capability && can && !can(link.capability)) continue;
    picked.push(link);
    if (picked.length === 4) break;
  }
  return picked;
}
