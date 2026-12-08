import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';

/** True when a document was sent to this person (or by them): shows the "Sign documents" menu item to people without People > Documents. */
export default function useSignDocuments(enabled, orgId) {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let alive = true;
    setHas(false);
    if (enabled) apiClient.get('/document-centre/sign-requests', { params: { scope: 'mine' } }).then(({ data }) => { if (alive) setHas((data.data || []).length > 0); }).catch(() => {});
    return () => { alive = false; };
  }, [enabled, orgId]);
  return has;
}
