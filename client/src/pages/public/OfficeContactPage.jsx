import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Globe, Mail, MapPin, Phone } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';

const webHref = (w) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);

/** The page an ID card's QR code opens: the office's contact details and email. No login. */
export default function OfficeContactPage() {
  const { id } = useParams();
  const [info, setInfo] = useState(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let live = true;
    apiClient.get(`/public/office-contact/${encodeURIComponent(id)}`)
      .then(({ data }) => { if (live) setInfo(data.data); })
      .catch((err) => { if (live) setProblem(apiErrorMessage(err, 'This page was not found')); });
    return () => { live = false; };
  }, [id]);

  const rows = info ? [
    { icon: Phone, label: 'Phone', value: info.phone, href: info.phone && `tel:${info.phone.replace(/[^+\d]/g, '')}` },
    { icon: Mail, label: 'Email', value: info.email, href: info.email && `mailto:${info.email}` },
    { icon: Globe, label: 'Website', value: info.website, href: info.website && webHref(info.website) },
    { icon: MapPin, label: 'Address', value: info.address, href: null },
  ].filter((r) => r.value) : [];

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas-muted px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-tertiary-200 bg-white p-6 shadow-sm">
        {problem && <p role="alert" className="text-sm text-red-600">{problem}</p>}
        {!info && !problem && <p className="text-sm text-tertiary-500">Loading...</p>}
        {info && (
          <>
            <h1 className="text-xl font-semibold text-tertiary-900">{info.company}</h1>
            {info.tagline && <p className="mt-0.5 text-sm text-tertiary-500">{info.tagline}</p>}
            <p className="mt-1 text-xs text-tertiary-500">{info.office}</p>
            {rows.length === 0 ? (
              <p className="mt-5 text-sm text-tertiary-500">No contact details have been added for this office yet.</p>
            ) : (
              <ul className="mt-5 divide-y divide-tertiary-100">
                {rows.map(({ icon: Icon, label, value, href }) => (
                  <li key={label} className="flex items-start gap-3 py-3">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 text-tertiary-400" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-xs text-tertiary-500">{label}</p>
                      {href ? <a href={href} className="break-words text-sm font-medium text-primary-700 hover:underline">{value}</a> : <p className="break-words text-sm text-tertiary-900">{value}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </main>
  );
}
