import { useEffect, useState } from 'react';
import apiClient from './apiClient.js';

/** True for a named payment approver of the company who is not an admin: they get the Payment Approvals menu item. */
export function usePaymentApprover(enabled, orgId) {
  const [approves, setApproves] = useState(false);
  useEffect(() => {
    let live = true;
    setApproves(false);
    if (enabled) {
      apiClient.get('/payment-queue/me')
        .then(({ data }) => { if (live) setApproves(!data.data.is_admin && (data.data.approver || data.data.final)); })
        .catch(() => {});
    }
    return () => { live = false; };
  }, [enabled, orgId]);
  return approves;
}
