/**
 * Who gets the calendar's "All" (every interview / meeting) - interviews.service seesAllCalendar, the rule the calendar page shows
 * the button by. In a company on permissions the role is derived (a recruiter with extra grants derives 'admin', which the app shows
 * as 'employee'), so there it follows the recruitment view permissions: two people with the same recruitment permissions must get
 * the same answer whatever role their grants derive.
 * Pure function: no database.
 */
const { seesAllCalendar } = require('../src/modules/interviews/interviews.service');

const onPermissions = (permissions, level = 'employee', role = 'admin') => ({ role, access: { mode: 'permissions', level, permissions } });

describe('seesAllCalendar', () => {
  test('plain roles: admin, recruiter, sales and BDA see All; an employee does not', () => {
    for (const role of ['admin', 'recruiter', 'sales', 'bda']) expect(seesAllCalendar({ role })).toBe(true);
    expect(seesAllCalendar({ role: 'employee' })).toBe(false);
    expect(seesAllCalendar(null)).toBe(false);
  });

  test('permissions: same recruitment permissions, same answer, whatever the derived role says', () => {
    const recruiting = { 'pipeline.view': true, 'requirements.view': true, 'submissions.view': true, 'accounts.view': true };
    expect(seesAllCalendar(onPermissions({ ...recruiting, 'website.view': true }, 'employee', 'admin'))).toBe(true);
    expect(seesAllCalendar(onPermissions({ ...recruiting, 'accounts.update': 'all' }, 'employee', 'recruiter'))).toBe(true);
    expect(seesAllCalendar(onPermissions({ 'accounts.view': true }, 'employee', 'employee'))).toBe(true);
  });

  test('permissions: no recruitment view permission means My interviews only, even when the derived role is a plain recruiter role', () => {
    expect(seesAllCalendar(onPermissions({ 'attendance.view': 'all', 'finance.view': true }, 'employee', 'admin'))).toBe(false);
    expect(seesAllCalendar(onPermissions({}, 'employee', 'recruiter'))).toBe(false);
  });

  test('permissions: admin and super admin levels always see All', () => {
    expect(seesAllCalendar(onPermissions({}, 'admin'))).toBe(true);
    expect(seesAllCalendar(onPermissions({}, 'super_admin'))).toBe(true);
  });
});
