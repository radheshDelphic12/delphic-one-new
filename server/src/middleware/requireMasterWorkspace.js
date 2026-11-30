const prisma = require('../config/db');
const { fail } = require('../utils/response');

// Gates the strategic/recruitment layer (accounts/requirements/profiles/
// submissions/pipeline, reports, analytics, financials) to the group's
// master workspace (Delphic Global) only — see Org.is_master_workspace.
// Re-read from the DB on every request, same posture as requireModule() /
// authorizeSuperadmin / authorizeGroupSuperadmin, so a flag flip takes
// effect on the very next request rather than waiting for a fresh token.
//
// A missing org context is a hard 403. login/refresh issue `org_id: null`
// to anyone without an active OrgMembership — which includes an offboarded
// employee whose memberships were all ended but whose User row is still
// active. Passing that through let ex-members keep reading candidates, CVs
// and client data after they left. authenticate's resolveOrgContext only
// sets org_membership_id for an *active* membership, so requiring both
// fields means "currently employed in the master workspace".
function requireMasterWorkspace(req, res, next) {
  if (!req.user?.org_id || !req.user?.org_membership_id) {
    return fail(res, 403, 'Active organization membership required');
  }
  return isMasterWorkspace(req.user.org_id)
    .then((isMaster) => {
      if (!isMaster) return fail(res, 403, 'This is only available for the master workspace');
      return next();
    })
    .catch(next);
}

async function isMasterWorkspace(orgId) {
  if (!orgId) return false;
  const org = await prisma.org.findUnique({ where: { id: orgId }, select: { is_master_workspace: true, status: true } });
  return Boolean(org && org.is_master_workspace && org.status === 'active');
}

// A Delphic One customer workspace (a company sold as the SaaS product): it runs the same product modules as the master workspace, each one
// only while the person's slot is entitled to it - that check is saasGate (inside authenticate), and the tenant read guard keeps its data apart.
// Our other group companies (Zephyr, Gulati, ...) are neither, and stay out of these modules as before.
async function isCustomerWorkspace(orgId) {
  if (!orgId) return false;
  const c = await prisma.saasCustomer.findUnique({ where: { org_id: orgId }, select: { status: true } });
  return Boolean(c && c.status !== 'deleted');
}

async function isProductWorkspace(orgId) {
  return (await isMasterWorkspace(orgId)) || isCustomerWorkspace(orgId);
}

// The product modules (recruitment, reports, projects, interviews, ...): the master workspace, and customer workspaces on their entitlement.
// Things that only make sense for Delphic itself (our website, our vendor mailbox, our AI account) keep requireMasterWorkspace.
function requireProductWorkspace(req, res, next) {
  if (!req.user?.org_id || !req.user?.org_membership_id) {
    return fail(res, 403, 'Active organization membership required');
  }
  return isProductWorkspace(req.user.org_id)
    .then((ok) => {
      if (!ok) return fail(res, 403, 'This module is not part of this company');
      return next();
    })
    .catch(next);
}

module.exports = requireMasterWorkspace;
module.exports.isMasterWorkspace = isMasterWorkspace;
module.exports.isCustomerWorkspace = isCustomerWorkspace;
module.exports.isProductWorkspace = isProductWorkspace;
module.exports.requireProductWorkspace = requireProductWorkspace;
