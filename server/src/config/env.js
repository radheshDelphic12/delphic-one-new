require('dotenv').config();

const PLACEHOLDER_SECRETS = new Set([
  'dev_access_secret_change_me',
  'dev_refresh_secret_change_me',
  'change_me_access',
  'change_me_refresh',
  'local_dev_access_secret_do_not_use_in_prod_01',
  'local_dev_refresh_secret_do_not_use_in_prod_01',
]);

function isWeakSecret(value) {
  if (!value || typeof value !== 'string') return true;
  if (value.length < 32) return true;
  if (value.startsWith('local_dev_')) return true;
  return PLACEHOLDER_SECRETS.has(value);
}

function assertProductionConfig(config, rawEnv = process.env) {
  if (config.nodeEnv !== 'production') return;

  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL is required');
  if (isWeakSecret(config.jwt.accessSecret)) {
    problems.push('JWT_ACCESS_SECRET must be set to a non-placeholder value of at least 32 characters');
  }
  if (isWeakSecret(config.jwt.refreshSecret)) {
    problems.push('JWT_REFRESH_SECRET must be set to a non-placeholder value of at least 32 characters');
  }
  if (!rawEnv.CORS_ORIGIN) {
    problems.push('CORS_ORIGIN must be set explicitly in production');
  }
  if (problems.length > 0) {
    throw new Error(`Production config invalid:\n- ${problems.join('\n- ')}`);
  }
}

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  logLevel: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
  databaseUrl: process.env.DATABASE_URL,
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpires: process.env.JWT_ACCESS_EXPIRES || '1h',
    refreshExpires: process.env.JWT_REFRESH_EXPIRES || '7d',
  },
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  // The address candidates see for the careers pages, e.g. https://delphic.in/career (no trailing slash). Leave it empty until
  // the website's rewrite to /delphic/career is live; it only feeds the "Copy link" button and the canonical link.
  publicCareersBase: String(process.env.PUBLIC_CAREERS_BASE || '').trim().replace(/\/+$/, ''),
  // Business timezone for human-readable dates in notifications / emails. The
  // server clock is UTC; without this, notification times render in UTC.
  timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
  uploadDir: process.env.UPLOAD_DIR || './uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 10,
  // In-process background jobs (interview reminder cron). Off in tests; opt out in
  // any single environment with ENABLE_JOBS=false. See docs/guides/DEPLOY-RUNBOOK.md.
  jobs: {
    enabled: process.env.NODE_ENV !== 'test' && process.env.ENABLE_JOBS !== 'false',
  },
  // Email: NOTIFICATIONS_SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465), or NOTIFICATIONS_SMTP_HOST/_PORT/_SECURE/_USER/_PASS
  // (lib/email/smtpConfig.js), turns on real delivery from the email_outbox queue (lib/email/outbox.js); unset, queued mail is
  // marked `skipped`. docs/guides/EMAIL-SMTP-PRODUCTION.md lists what production needs. msGraph (Teams meeting creation) is still reserved: nothing reads it yet.
  notifications: {
    email: {
      from: process.env.NOTIFICATIONS_EMAIL_FROM || null,
      smtpUrl: process.env.NOTIFICATIONS_SMTP_URL || null,
      // transport options built from the separate NOTIFICATIONS_SMTP_* values (null when none are set)
      smtp: require('../lib/email/smtpConfig').smtpOptionsFromEnv(process.env),
      // Microsoft Graph app-only send (lib/email/graphMail.js); wins over SMTP when set. null when the three app values are not all set.
      graph: require('../lib/email/graphMail').graphOptionsFromEnv(process.env),
    },
    msGraph: {
      tenantId: process.env.MS_GRAPH_TENANT_ID || null,
      clientId: process.env.MS_GRAPH_CLIENT_ID || null,
      clientSecret: process.env.MS_GRAPH_CLIENT_SECRET || null,
    },
  },
  // Angel One SmartAPI (Gulati > Stocks > Market live prices and charts). Credentials stay in the server environment, never in code.
  // Unset, the Market tab says live data is not connected; trades, holdings and typed-in prices work as before.
  angelOne: {
    apiKey: process.env.ANGEL_API_KEY || null,
    clientCode: process.env.ANGEL_CLIENT_CODE || null,
    pin: process.env.ANGEL_PIN || null,
    totpSecret: process.env.ANGEL_TOTP_SECRET || null,
  },
  // Teams meetings created in the organiser's Outlook calendar (lib/microsoft/teamsMeetings.js, MS_GRAPH_* credentials). Off until switched on.
  teams: { enabled: String(process.env.TEAMS_INTEGRATION_ENABLED || '').toLowerCase() === 'true' },
  // AI interview (modules/aiInterviews): the Anthropic API key stays in the server environment, never in code. Unset, a started
  // interview cannot ask questions (the candidate sees "try again later"); answers already given are never lost.
  aiInterview: {
    apiKey: process.env.ANTHROPIC_API_KEY || null,
    model: process.env.AI_INTERVIEW_MODEL || 'claude-sonnet-5-5',
    // Only for a user-level key (sk-ant-usr-...), which Anthropic wants tied to a workspace; a workspace key does not need it.
    workspaceId: process.env.ANTHROPIC_WORKSPACE_ID || null,
    maxOutputTokens: Number(process.env.AI_INTERVIEW_MAX_OUTPUT_TOKENS) || 1200,
  },
  // GIF suggestions while writing a birthday / anniversary message (Announcements card). The Giphy API key stays on the server; unset = no GIF picker, messages still work.
  gifs: {
    apiKey: process.env.GIPHY_API_KEY || null,
  },
  // Zephyr lead automation (n8n). The workflow sends AI-found prospects to /api/v1/public/zephyr-automation with this key in the
  // x-automation-key header. Unset or shorter than 32 characters = the endpoints answer 404 as if they did not exist.
  zephyrAutomation: {
    key: process.env.ZEPHYR_AUTOMATION_KEY && process.env.ZEPHYR_AUTOMATION_KEY.length >= 32 ? process.env.ZEPHYR_AUTOMATION_KEY : null,
    orgSlug: process.env.ZEPHYR_AUTOMATION_ORG_SLUG || 'zephyr',
  },
  // Marketing website control (modules/website). Each URL is one Apps Script
  // web app (…/exec) the website already uses; the secret must equal the
  // PLATFORM_SECRET script property on every one of them. Any value unset →
  // the feature is off (routes answer 503, the sync job does nothing).
  website: {
    scriptSecret: process.env.WEBSITE_SCRIPT_SECRET || null,
    scripts: {
      jobs: process.env.WEBSITE_JOBS_SCRIPT_URL || null,
      contact: process.env.WEBSITE_CONTACT_SCRIPT_URL || null,
      career: process.env.WEBSITE_CAREER_SCRIPT_URL || null,
      secure: process.env.WEBSITE_SECURE_SCRIPT_URL || null,
    },
  },
  // Password Logger: the encryption key for stored passwords (at least 32 characters). Unset = passwords cannot be saved or shown.
  vaultKey: process.env.VAULT_KEY || null,
};

assertProductionConfig(env);

module.exports = env;
module.exports.assertProductionConfig = assertProductionConfig;
module.exports.isWeakSecret = isWeakSecret;
