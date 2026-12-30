# Password Logger

Sidebar > **Password Logger** (`/password-vault`), in every company workspace. Logins of each company and of clients' platforms, with access given person by person and taken back.

## Who can do what

| Person | Can |
|---|---|
| Group superadmin | Manage the logins of every company in their groups |
| Company admin | Manage that company's logins |
| Anyone else (including contractors) | See and open only the logins given to them |

Managing means: add, edit, remove, give access (optionally with a last day), take it back, take back everything one person has, and read the history.

## Access ends

- When an admin removes it (one login, or every login of that person).
- After the last day set on the grant.
- When the person is marked inactive or no longer works in the company or group. Nothing has to be clicked.

If someone who saw the current password loses access, the login shows **Change this password** until a new password is saved. Removing access cannot make a person forget a password.

## Security

- Passwords are encrypted (AES-256-GCM) with `VAULT_KEY`, at least 32 characters, from the server's environment. Without it nothing can be saved or shown.
- **Keep a copy of `VAULT_KEY` somewhere safe.** If it is lost or changed, stored passwords cannot be read and have to be entered again.
- Lists never contain passwords. Opening one is a separate call, recorded in the history, not cached, and limited to 30 in 10 minutes per person.
- The encryption protects the database and its backups. It does not protect against someone who controls the server code or its environment.

## Production step

Add `VAULT_KEY=<random value>` to `/opt/delphic/.env` before deploying (`openssl rand -base64 48`). `docker-compose.yml` passes it to the server.

## Code

`server/src/modules/vault/`, `server/src/lib/secretBox.js`, `client/src/pages/vault/PasswordVaultPage.jsx`, tables `vault_entries`, `vault_grants`, `vault_events` (migration `20261231970000_password_vault`). Test: `server/tests/password-vault.test.js`.
