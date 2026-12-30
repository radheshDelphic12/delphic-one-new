import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { cardDocument, printCards } from '../people/idCardPrint.js';

const readAsDataUrl = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(blob); });

/** Settings > My ID card: the signed-in person's own card, to view and print. Details and photo are changed by People admins. */
export default function MyIdCardTab() {
  const [card, setCard] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { data } = await apiClient.get('/id-cards/mine');
        const mine = data.data;
        const photo = mine.person.has_photo
          ? await apiClient.get('/id-cards/mine/photo', { responseType: 'blob' }).then((res) => readAsDataUrl(res.data)).catch(() => null)
          : null;
        setCard({ ...mine, photo });
      } catch (err) {
        setError(err.response?.data?.error?.message || err.response?.data?.message || 'Could not load your ID card.');
      }
    })();
  }, []);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!card) return <Skeleton className="h-64" rounded="xl" />;

  const print = () => {
    const win = window.open('', '_blank');
    if (!win) return setError('Allow pop-ups for this site to print the card.');
    return printCards(win, [card]);
  };

  return (
    <section className="rounded-2xl border border-tertiary-100 bg-white p-5 shadow-card" data-testid="my-id-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-sm font-semibold text-tertiary-900">My ID card</h2>
          <p className="text-xs text-tertiary-500">To correct a detail, ask your HR team. Your photo is your profile picture (Settings, Account tab).</p>
        </div>
        <button type="button" className="btn-primary text-xs" onClick={print}><Printer className="mr-1 inline h-4 w-4" aria-hidden="true" />Print / save as PDF</button>
      </div>
      <iframe title="My ID card" srcDoc={cardDocument(card)} sandbox="allow-same-origin" className="mt-4 h-[350px] w-full rounded-xl border border-tertiary-100 bg-[#fff]" />
    </section>
  );
}
