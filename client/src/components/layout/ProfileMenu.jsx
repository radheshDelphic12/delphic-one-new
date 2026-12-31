import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { LogOut, Settings, X } from 'lucide-react';
import Avatar from '../ui/Avatar.jsx';

/** The signed-in person's picture at the top right; it opens a card with their account, settings and log out. */
export default function ProfileMenu({ user, settingsTo, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!user) return null;
  return (
    <div className="relative ml-1" ref={ref}>
      <button
        type="button"
        className="flex rounded-full p-0.5 ring-2 ring-transparent transition hover:ring-primary-200 aria-expanded:ring-primary-300"
        aria-label="Account options"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar name={user.name} userId={user.id} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Your account"
            className="absolute right-0 z-[45] mt-2 w-72 rounded-3xl border border-tertiary-200 bg-white p-4 text-center shadow-card max-sm:fixed max-sm:inset-x-2 max-sm:w-auto"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
          >
            <button type="button" className="absolute right-3 top-3 rounded-full p-1 text-tertiary-400 hover:bg-tertiary-50 hover:text-tertiary-700" aria-label="Close" onClick={() => setOpen(false)}>
              <X className="h-4 w-4" />
            </button>
            <p className="truncate px-7 text-xs font-medium text-tertiary-600">{user.email}</p>
            <div className="mt-3 flex justify-center">
              <Avatar name={user.name} userId={user.id} className="!h-16 !w-16 !text-2xl" />
            </div>
            <p className="mt-2 break-words font-heading text-base font-semibold text-tertiary-900">{user.name}</p>
            {user.active_org?.name && <p className="text-xs text-tertiary-500">{user.active_org.name}</p>}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Link to={settingsTo} onClick={() => setOpen(false)} className="flex items-center justify-center gap-2 rounded-xl border border-tertiary-200 py-2.5 text-sm font-medium text-tertiary-700 hover:bg-tertiary-50">
                <Settings className="h-4 w-4" aria-hidden="true" />Settings
              </Link>
              <button type="button" onClick={() => { setOpen(false); onLogout(); }} className="flex items-center justify-center gap-2 rounded-xl border border-tertiary-200 py-2.5 text-sm font-medium text-tertiary-700 hover:border-red-100 hover:bg-red-50 hover:text-red-700">
                <LogOut className="h-4 w-4" aria-hidden="true" />Log out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
