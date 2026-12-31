import { useAuth } from '../../lib/authContext.jsx';
import LeaveBalancesPanel from '../leave/LeaveBalancesPanel.jsx';
import AnnouncementsCard from './AnnouncementsCard.jsx';
import MyWorkCard from './MyWorkCard.jsx';
import MyTimingsCard from './MyTimingsCard.jsx';
import MyExpensesCard from './MyExpensesCard.jsx';
import SharedCampaignsCard from './SharedCampaignsCard.jsx';
import MyTeamsCard from './MyTeamsCard.jsx';
import TeamAllocationCard from './TeamAllocationCard.jsx';
import CelebrationBadge from './CelebrationBadge.jsx';
import { DashboardHero } from './HeroBanner.jsx';
import BenchCard from './BenchCard.jsx';
import { DashboardCheckinCard } from '../time/LocationCheckinTab.jsx';
import SpeakUpDashboardCard from '../speakup/SpeakUpDashboardCard.jsx';

/**
 * The home for everyone without the recruitment dashboard (employees, IT, every company outside Delphic Global, and the group
 * superadmin), laid out on one grid with one card style: banner with the person's own shortcuts -> their celebration (on the day) ->
 * check-in beside Speak Up -> my projects -> teams beside announcements -> team allocations; admins also get bench and leave balances.
 * Panels with nothing to show hide themselves. One column on phones.
 */
export default function LightweightDashboard({ isAdmin = false }) {
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <DashboardHero />

      <CelebrationBadge variant="section" />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <DashboardCheckinCard className="h-full xl:col-span-2" />
        <SpeakUpDashboardCard className="h-full" />
      </div>

      <MyTimingsCard />

      <MyExpensesCard />

      <SharedCampaignsCard />

      <MyWorkCard />

      <div className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-3">
        <MyTeamsCard className="xl:col-span-2" />
        <AnnouncementsCard showEmpty />
      </div>

      {user?.active_org?.is_master_workspace && <TeamAllocationCard />}
      {isAdmin && <BenchCard />}
      {isAdmin && <LeaveBalancesPanel compact />}
    </div>
  );
}
