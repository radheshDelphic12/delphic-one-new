import { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAuth } from '../../lib/authContext.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { orgLogo } from '../../lib/orgLogo.js';
import { confirmAction } from '../../lib/confirmAction.js';

const MAX_BYTES = 65 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/**
 * Settings > Company (Admin / Super Admin): the open workspace's logo, shown in the sidebar, the workspace menu and on letters. To set
 * another workspace's logo, switch to it from the workspace menu first.
 */
export default function CompanyLogoTab() {
  const { user, patchSession } = useAuth();
  const { pushError, pushSuccess } = useAlerts();
  const [saving, setSaving] = useState(false);
  const input = useRef(null);
  const org = user?.active_org;
  const current = orgLogo(org);

  async function save(logo) {
    setSaving(true);
    try {
      const { data } = await apiClient.patch('/orgs/current/logo', { logo_url: logo });
      patchSession({ org: { logo_url: data.data.logo_url } });
      pushSuccess(logo ? 'Logo saved' : 'Logo removed');
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the logo'), 'Not saved');
    } finally {
      setSaving(false);
    }
  }
  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!TYPES.includes(file.type)) { pushError('Use a PNG, JPEG or WebP image.', 'Not saved'); return; }
    if (file.size > MAX_BYTES) { pushError(`The image is ${Math.round(file.size / 1024)} KB; use one of up to 65 KB.`, 'Too large'); return; }
    save(await readAsDataUrl(file));
  }
  async function remove() {
    if (!await confirmAction(`Remove the logo of ${org?.name}?`)) return;
    save(null);
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-tertiary-100 bg-white shadow-card" data-testid="company-logo">
      <div className="border-b border-tertiary-100 px-5 py-3.5">
        <h2 className="font-heading text-sm font-semibold text-tertiary-900">Company logo</h2>
        <p className="mt-0.5 text-xs text-tertiary-500">The logo of {org?.name}, shown in the sidebar, the workspace menu and on letters. To change another workspace&apos;s logo, switch to it from the workspace menu first.</p>
      </div>
      <div className="flex flex-wrap items-center gap-5 px-5 py-5">
        <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border border-tertiary-200 bg-tertiary-50">
          {current ? <img src={current} alt={`${org?.name} logo`} className="max-h-full max-w-full object-contain" /> : <span className="text-3xl font-semibold text-tertiary-400">{String(org?.name || '?').slice(0, 1).toUpperCase()}</span>}
        </div>
        <div className="space-y-2">
          <input ref={input} type="file" accept={TYPES.join(',')} className="hidden" onChange={pick} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={saving} onClick={() => input.current?.click()}><ImagePlus className="h-4 w-4" />{org?.logo_url ? 'Change logo' : 'Upload logo'}</button>
            {org?.logo_url && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-danger-700" disabled={saving} onClick={remove}><Trash2 className="h-4 w-4" />Remove</button>}
          </div>
          <p className="text-xs text-tertiary-500">PNG, JPEG or WebP, up to 65 KB. A square image works best.</p>
        </div>
      </div>
    </section>
  );
}
