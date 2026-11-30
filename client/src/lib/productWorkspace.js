/**
 * Where the product modules (recruitment, reports, projects, interviews, ...) run: the master workspace, and a Delphic One customer
 * workspace (on its plan - the server hides and refuses what the plan lacks). `strict` = Delphic's own things (our website, our AI account),
 * never a customer's. Mirrors requireProductWorkspace / requireMasterWorkspace on the server.
 */
export function isProductWorkspace(user, strict = false) {
  const org = user?.active_org;
  if (org?.is_master_workspace) return true;
  return !strict && Boolean(org?.is_customer_workspace);
}
