import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './app/App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { AuthProvider } from './lib/authContext.jsx';
import { AlertProvider } from './lib/alerts/alertContext.jsx';
import { NotificationsProvider } from './lib/notifications/notificationsContext.jsx';
import TrackInWalletHost from './components/payments/TrackInWalletHost.jsx';
import ConfirmHost from './components/ui/ConfirmHost.jsx';
import './styles/theme.css';
import './styles/global.css';
import { reloadForNewBuild } from './lib/lazyPage.js';

// Vite fires this when a preloaded file of an older build is gone after a deployment: reload once to pick up the new build.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadForNewBuild()) event.preventDefault();
});

// AuthProvider → AlertProvider → NotificationsProvider: the notifications context
// reads `user` (auth) and pushes "you have new notifications" via useAlerts, so it
// sits inside both.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <AlertProvider>
          <NotificationsProvider>
            {/* Last line of defence outside the app shell (sign-in, providers). */}
            <ErrorBoundary fullPage>
              <App />
            </ErrorBoundary>
            <TrackInWalletHost />
            <ConfirmHost />
          </NotificationsProvider>
        </AlertProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
