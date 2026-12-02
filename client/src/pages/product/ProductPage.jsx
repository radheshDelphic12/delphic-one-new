import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight, Boxes, Building, Building2, Check, Code2, Download, HeartHandshake, IdCard, Landmark, Layers, LineChart, LockKeyhole, Network, Pickaxe, Pill, Sparkles, TrendingUp, UsersRound, Wine, X, ZoomIn } from 'lucide-react';
import { INDUSTRIES, PILLARS, STATS, STEPS } from './productData.js';

// Brand colours come from the Delphic One logo: a deep blue (#0048A8) and a sky blue (#0088E0), with #06306F for text.
// The sign-in page uses the same ones.
const GRADIENT = 'bg-gradient-to-br from-[#0048A8] to-[#0088E0]';
const GRADIENT_TEXT = 'bg-gradient-to-r from-[#0048A8] to-[#0088E0] bg-clip-text text-transparent';

const ICONS = { Boxes, Building, Building2, Code2, HeartHandshake, IdCard, Landmark, Layers, LineChart, LockKeyhole, Network, Pickaxe, Pill, TrendingUp, UsersRound, Wine };
const Icon = ({ name, className }) => {
  const C = ICONS[name] || Sparkles;
  return <C className={className} aria-hidden="true" />;
};

// Short names for the industry chips under the header
const CHIP = { recruitment: 'Recruitment', 'it-services': 'IT Services', people: 'People & Payroll', finance: 'Finance', 'real-estate': 'Real Estate', trading: 'Trading', investments: 'Investments', foundation: 'Foundations', beverages: 'Beverages', mining: 'Mining', pharma: 'Pharma', group: 'Group' };

const NAV = [['why', 'Why Delphic One'], ['industries', 'Industries'], ['how', 'How it works']];
const navOf = (id) => (id === 'why' || id === 'how' ? id : id ? 'industries' : '');

const src = (f) => `/product/${f}.webp`;

function Eyebrow({ children }) {
  return (
    <p className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-[#0088E0]">
      <span className="h-px w-6 bg-[#0088E0]" aria-hidden="true" />{children}
    </p>
  );
}

function Frame({ children, label, className = '' }) {
  return (
    <div className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_24px_60px_-24px_rgba(0,72,168,0.35)] ${className}`}>
      <div className="flex items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-3 py-2">
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" /><span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" /><span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        {label && <span className="ml-3 truncate rounded-md bg-white px-3 py-0.5 text-[11px] text-slate-400">{label}</span>}
      </div>
      {children}
    </div>
  );
}

function Shot({ shot, onOpen }) {
  return (
    <figure className="product-shot group">
      <button type="button" onClick={() => onOpen(shot)} className="relative block w-full text-left" aria-label={`Open ${shot.t} larger`}>
        <Frame label={`delphic.one / ${shot.t.toLowerCase()}`} className="transition group-hover:-translate-y-0.5 group-hover:shadow-[0_30px_70px_-24px_rgba(0,72,168,0.5)]">
          <img src={src(shot.f)} alt={`${shot.t}: ${shot.d}`} loading="lazy" className="block w-full" />
        </Frame>
        <span className="no-print absolute right-3 top-12 flex items-center gap-1 rounded-full bg-[#06306F]/85 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 transition group-hover:opacity-100"><ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />Enlarge</span>
      </button>
      <figcaption className="mt-3 px-1">
        <p className="text-sm font-bold text-[#06306F]">{shot.t}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-slate-600">{shot.d}</p>
      </figcaption>
    </figure>
  );
}

function Lightbox({ shot, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!shot) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex flex-col bg-[#06306F]/90 p-3 backdrop-blur-sm sm:p-6" role="dialog" aria-modal="true" aria-label={shot.t} onClick={onClose}>
      <div className="mb-3 flex items-center justify-between gap-4 text-white">
        <div><p className="font-bold">{shot.t}</p><p className="text-sm text-white/70">{shot.d}</p></div>
        <button type="button" onClick={onClose} className="rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-xl bg-white" onClick={(e) => e.stopPropagation()}>
        <img src={src(shot.f)} alt={shot.t} className="mx-auto block w-full max-w-[1600px]" />
      </div>
    </div>
  );
}

function IndustrySection({ ind, index, onOpen }) {
  const flip = index % 2 === 1;
  const [lead, ...rest] = ind.shots;
  return (
    <section id={ind.id} className={`product-section scroll-mt-28 ${flip ? 'bg-[#EAF2FC]' : 'bg-white'}`}>
      <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
        <div className="flex items-end justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="flex items-center gap-4">
            <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg shadow-[#0048A8]/25 ${GRADIENT}`}><Icon name={ind.icon} className="h-7 w-7" /></span>
            <div>
              <Eyebrow>{String(index + 1).padStart(2, '0')} · {ind.tag}</Eyebrow>
              <h2 className="font-login mt-1 text-2xl font-extrabold tracking-tight text-[#06306F] sm:text-3xl">{ind.name}</h2>
            </div>
          </div>
          <span className="hidden rounded-full bg-[#0048A8]/10 px-3 py-1 text-xs font-semibold text-[#0048A8] sm:inline-block">{ind.shots.length} screens</span>
        </div>

        <div className="mt-8 grid items-start gap-8 lg:grid-cols-12">
          <div className={`lg:col-span-5 ${flip ? 'lg:order-2' : ''}`}>
            <p className="text-base leading-relaxed text-slate-600">{ind.intro}</p>
            <ul className="mt-6 space-y-3">
              {ind.features.map((f) => (
                <li key={f} className="flex gap-3 text-sm leading-relaxed text-slate-700">
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white ${GRADIENT}`}><Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /></span>{f}
                </li>
              ))}
            </ul>
          </div>
          <div className={`lg:col-span-7 ${flip ? 'lg:order-1' : ''}`}>
            <Shot shot={lead} onOpen={onOpen} />
          </div>
        </div>

        {rest.length > 0 && (
          <div className="mt-10 grid gap-x-6 gap-y-9 md:grid-cols-2">
            {rest.map((s) => <Shot key={s.f} shot={s} onOpen={onOpen} />)}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Public product booklet (/product): what Delphic One is, the industries it serves and, for each, the modules and features with real
 * screens. Opened from the sign-in page (same theme); "Save as PDF" prints it as a booklet to hand to a customer.
 */
export default function ProductPage() {
  const [open, setOpen] = useState(null);
  const [printing, setPrinting] = useState(false);
  // Save as PDF: load every screen first (they load lazily as you scroll), then open the browser's print dialog
  async function saveAsPdf() {
    setPrinting(true);
    const imgs = [...document.querySelectorAll('.product-page img')];
    imgs.forEach((i) => { i.loading = 'eager'; });
    await Promise.all(imgs.map((i) => (i.complete && i.naturalWidth ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 15000); }))));
    setPrinting(false);
    setTimeout(() => window.print(), 50);
  }
  const [active, setActive] = useState('');
  const stripRef = useRef(null);
  // Highlight the section being read: in the top bar and in the industry strip (scrolled into view there).
  useEffect(() => {
    const ids = ['why', 'industries', ...INDUSTRIES.map((i) => i.id), 'how'];
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top);
      if (seen[0]) setActive(seen[0].target.id);
    }, { rootMargin: '-35% 0px -60% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const strip = stripRef.current;
    const chip = strip?.querySelector(`[data-chip="${active}"]`);
    if (strip && chip && strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: chip.offsetLeft - strip.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' });
  }, [active]);
  useEffect(() => { document.title = 'Delphic One - Product guide'; }, []);
  return (
    <div className="product-page min-h-screen bg-white text-slate-800">
      <style>{`
        html { scroll-behavior: smooth; }
        .chips::-webkit-scrollbar { display: none; }
        @media print {
          /* the app hides everything outside a .print-area when printing; the whole booklet is printed */
          body .product-page, body .product-page * { visibility: visible !important; }
          .product-page { position: static !important; }
          .no-print { display: none !important; }
          /* a booklet: every section opens on a new page; a screen, a card or a feature never splits across pages */
          .product-section { break-before: page; }
          .product-shot, .product-page li, .product-page .rounded-2xl { break-inside: avoid; }
          .product-page h2, .product-page h3 { break-after: avoid; }
          /* gradient text does not print well: solid brand blue on paper */
          .product-page .bg-clip-text { background: none !important; -webkit-text-fill-color: #0048A8 !important; color: #0048A8 !important; }
          .product-page .backdrop-blur { backdrop-filter: none !important; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          @page { margin: 10mm; }
        }
      `}</style>

      <header className="no-print sticky top-0 z-40 border-b border-slate-200/70 bg-white/85 shadow-[0_8px_30px_-18px_rgba(0,72,168,0.35)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:gap-3 sm:px-8">
          <Link to="/login" aria-label="Delphic One sign in" className="shrink-0"><img src="/delphic-one-logo.png" alt="Delphic One" className="h-7 w-auto sm:h-10" /></Link>
          <nav className="ml-auto hidden items-center gap-1 rounded-full border border-slate-200/80 bg-slate-50/80 p-1 text-sm font-medium lg:flex" aria-label="Sections">
            {NAV.map(([id, label]) => {
              const on = navOf(active) === id;
              return (
                <a key={id} href={`#${id}`} aria-current={on ? 'true' : undefined} className={`rounded-full px-4 py-1.5 transition duration-200 ${on ? 'bg-white text-[#0048A8] shadow-[0_2px_8px_-2px_rgba(0,72,168,0.35)] ring-1 ring-[#0048A8]/10' : 'text-slate-600 hover:text-[#0048A8]'}`}>{label}</a>
              );
            })}
          </nav>
          <button type="button" onClick={saveAsPdf} disabled={printing} className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-white p-2 sm:px-3.5 text-sm font-medium text-slate-700 transition hover:border-[#0088E0]/50 hover:text-[#0048A8] lg:ml-0"><Download className={`h-4 w-4 ${printing ? 'animate-bounce' : ''}`} aria-hidden="true" /><span className="sr-only sm:not-sr-only">{printing ? 'Preparing…' : 'Save as PDF'}</span></button>
          <Link to="/login" className="whitespace-nowrap rounded-full bg-[#0048A8] px-4 py-2 text-sm font-semibold sm:px-5 text-white shadow-[0_6px_16px_-6px_rgba(0,72,168,0.7),inset_0_1px_0_rgba(255,255,255,0.25)] transition hover:-translate-y-px hover:bg-[#003d92]">Sign in</Link>
        </div>
        <div className="border-t border-slate-100/80 bg-gradient-to-r from-[#F5F9FE] via-white to-[#F5F9FE]">
          <div ref={stripRef} className="chips mx-auto max-w-6xl overflow-x-auto px-5 py-2 [mask-image:linear-gradient(to_right,transparent,#000_20px,#000_calc(100%-28px),transparent)] sm:px-8 xl:overflow-visible xl:[mask-image:none]" aria-label="Industries">
            <div className="flex w-max items-center gap-1 xl:w-full xl:justify-between">
              {INDUSTRIES.map((i) => {
                const on = active === i.id;
                return (
                  <a key={i.id} data-chip={i.id} href={`#${i.id}`} aria-current={on ? 'true' : undefined} className={`inline-flex items-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition duration-200 ${on ? 'bg-[#0048A8] text-white shadow-[0_4px_12px_-4px_rgba(0,72,168,0.6)]' : 'text-slate-600 hover:bg-white hover:text-[#0048A8] hover:shadow-sm hover:ring-1 hover:ring-[#0048A8]/10'}`}>
                    {CHIP[i.id] || i.name}
                  </a>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      {/* Cover */}
      <section className="product-hero relative overflow-hidden bg-gradient-to-br from-[#E6F0FC] via-[#C6DDF7] to-[#93BDEC]">
        <div className="pointer-events-none absolute -right-44 -top-44 h-[34rem] w-[34rem] rounded-full bg-[#0088E0]/20" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-56 -left-40 h-[30rem] w-[30rem] rounded-full bg-[#0048A8]/15" aria-hidden="true" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-14 sm:px-8 sm:pb-24 sm:pt-20 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <img src="/delphic-one-logo.png" alt="Delphic One" className="hidden h-16 w-auto print:block" />
            <p className="inline-flex print:mt-8 items-center gap-2 rounded-full border border-[#0048A8]/15 bg-white/80 px-3 py-1 text-xs font-semibold text-[#0048A8] shadow-sm"><span className="h-1.5 w-1.5 rounded-full bg-[#0088E0]" aria-hidden="true" />Product guide</p>
            <h1 className="font-login mt-4 text-4xl font-extrabold leading-[1.1] tracking-tight text-[#06306F] sm:text-5xl">
              One platform to run <span className={GRADIENT_TEXT}>every part of your business.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">People, projects, finance and reporting for every company you run, with workspaces ready for recruitment, IT services, real estate, trading, investments, mining, pharma and more.</p>
            <div className="no-print mt-8 flex flex-wrap gap-3">
              <a href="#industries" className="group relative inline-flex h-[52px] items-center gap-3 overflow-hidden rounded-full bg-[#0048A8] pl-7 pr-2 text-[15px] font-semibold tracking-tight text-white shadow-[0_10px_24px_-8px_rgba(0,72,168,0.75),inset_0_1px_0_rgba(255,255,255,0.28)] transition duration-300 hover:-translate-y-0.5 hover:bg-[#003d92] hover:shadow-[0_16px_32px_-10px_rgba(0,72,168,0.85),inset_0_1px_0_rgba(255,255,255,0.32)] active:translate-y-0 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0088E0]/40">
                <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent" aria-hidden="true" />
                <span className="relative">Explore the industries</span>
                <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0048A8] shadow-sm transition duration-300 group-hover:translate-y-0.5"><ArrowDown className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden="true" /></span>
              </a>
              <Link to="/login" className="inline-flex h-[52px] items-center rounded-full border border-[#0048A8]/30 bg-white/70 px-8 text-[15px] font-semibold tracking-tight text-[#0048A8] shadow-sm transition duration-300 hover:-translate-y-0.5 hover:bg-white focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0088E0]/40">Sign in</Link>
            </div>
          </div>
          <div className="relative hidden h-[27rem] lg:col-span-6 lg:block" aria-hidden="true">
            <Frame className="absolute right-0 top-0 w-[88%] rotate-[2deg]"><img src={src('fn-financials')} alt="" className="block w-full" /></Frame>
            <Frame className="absolute bottom-0 left-0 w-[72%] -rotate-[2deg]"><img src={src('hr-pipeline')} alt="" className="block w-full" /></Frame>
            <Frame className="absolute -bottom-6 right-6 w-[46%] rotate-[3deg]"><img src={src('vc-portfolio')} alt="" className="block w-full" /></Frame>
          </div>
        </div>
        <div className="relative mx-auto max-w-6xl px-5 pb-14 sm:px-8">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {STATS.map((s) => (
              <div key={s.label} className="rounded-2xl border border-white bg-white/80 p-5 shadow-[0_12px_40px_-20px_rgba(0,72,168,0.35)] backdrop-blur">
                <dt className={`font-login text-3xl font-extrabold ${GRADIENT_TEXT}`}>{s.value}</dt>
                <dd className="mt-1 text-sm text-slate-600">{s.label}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="product-section scroll-mt-28 bg-white">
        <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
          <Eyebrow>Why Delphic One</Eyebrow>
          <h2 className="font-login mt-3 max-w-2xl text-2xl font-extrabold tracking-tight text-[#06306F] sm:text-4xl">Built for owners who run more than one thing.</h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PILLARS.map((p) => (
              <div key={p.title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_12px_40px_-24px_rgba(0,72,168,0.4)] transition hover:-translate-y-0.5 hover:border-[#0088E0]/50">
                <span className={`flex h-12 w-12 items-center justify-center rounded-xl text-white shadow-md shadow-[#0048A8]/20 ${GRADIENT}`}><Icon name={p.icon} className="h-6 w-6" /></span>
                <h3 className="mt-5 font-bold text-[#06306F]">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{p.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Industries index */}
      <section id="industries" className="product-section scroll-mt-28 bg-[#EAF2FC]">
        <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
          <Eyebrow>Industries</Eyebrow>
          <h2 className="font-login mt-3 max-w-2xl text-2xl font-extrabold tracking-tight text-[#06306F] sm:text-4xl">A ready workspace for your kind of business.</h2>
          <p className="mt-4 max-w-2xl text-slate-600">Choose the workspace that fits. Each one has its own screens, reports and numbers, and they all share the same people, finance and control tools. Select one to see its modules and screens.</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {INDUSTRIES.map((i, n) => (
              <a key={i.id} href={`#${i.id}`} className="group relative flex gap-4 overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_12px_40px_-26px_rgba(0,72,168,0.45)] transition hover:-translate-y-0.5 hover:border-[#0088E0]/60">
                <span className="absolute right-3 top-1 font-login text-5xl font-extrabold text-[#0048A8]/[0.06]" aria-hidden="true">{String(n + 1).padStart(2, '0')}</span>
                <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white ${GRADIENT}`}><Icon name={i.icon} className="h-6 w-6" /></span>
                <span className="relative min-w-0">
                  <span className="block font-bold text-[#06306F]">{i.name}</span>
                  <span className="mt-0.5 block text-sm text-slate-500">{i.tag}</span>
                  <span className="no-print mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#0048A8]">See screens <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" aria-hidden="true" /></span>
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>

      {INDUSTRIES.map((ind, i) => <IndustrySection key={ind.id} ind={ind} index={i} onOpen={setOpen} />)}

      {/* How */}
      <section id="how" className="product-section scroll-mt-28 bg-white">
        <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
          <Eyebrow>How it works</Eyebrow>
          <h2 className="font-login mt-3 text-2xl font-extrabold tracking-tight text-[#06306F] sm:text-4xl">Up and running in three steps.</h2>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative rounded-2xl border border-slate-200 bg-white p-7 shadow-[0_12px_40px_-26px_rgba(0,72,168,0.45)]">
                <span className={`font-login flex h-11 w-11 items-center justify-center rounded-full text-lg font-extrabold text-white shadow-md shadow-[#0048A8]/25 ${GRADIENT}`}>{i + 1}</span>
                <h3 className="mt-5 font-bold text-[#06306F]">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Closing */}
      <section className="product-section relative overflow-hidden bg-gradient-to-br from-[#0048A8] via-[#003a8a] to-[#06306F] text-white">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#0088E0]/25" aria-hidden="true" />
        <div className="relative mx-auto max-w-6xl px-5 py-16 text-center sm:px-8 sm:py-24">
          <img src="/delphic-one-logo-white.png" alt="Delphic One" className="mx-auto h-12 w-auto sm:h-14" />
          <h2 className="font-login mx-auto mt-8 max-w-2xl text-3xl font-extrabold tracking-tight sm:text-4xl">Powering Businesses. Connecting Industries.</h2>
          <p className="mx-auto mt-4 max-w-xl text-white/75">See your own business in these screens. Ask for a walk-through with your data and your workflow.</p>
          <div className="no-print mt-9 flex flex-wrap justify-center gap-3">
            <a href="https://delphic.in" target="_blank" rel="noreferrer" className="rounded-xl bg-white px-7 py-3 text-sm font-bold text-[#0048A8] shadow-lg hover:bg-[#EAF2FC]">Talk to us</a>
            <Link to="/login" className="inline-flex h-[52px] items-center rounded-full border border-white/40 px-9 text-[15px] font-semibold tracking-tight text-white transition duration-300 hover:bg-white/10">Sign in</Link>
          </div>
          <p className="mx-auto mt-12 max-w-2xl text-xs leading-relaxed text-white/55">Screens in this guide show sample data from demonstration workspaces. Features and screens may evolve. © {new Date().getFullYear()} Delphic One.</p>
        </div>
      </section>

      <Lightbox shot={open} onClose={() => setOpen(null)} />
    </div>
  );
}
