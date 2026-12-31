# Password Logger

Sidebar > **Password Logger** (`/password-vault`), in every company workspace. Logins of each company and of clients' platforms: people add them, admins share them and take access back.

## Who can do what

| Person | Can |
|---|---|
| Group superadmin | Everything, in every company of their groups |
| Company admin | Everything in that company, including naming password managers |
| Password manager (named by an admin, per company) | Add, edit, remove, restore, share and read the history of that company's logins. Cannot name other managers |
| Employee | Add logins of their own; edit, remove and read the history of those. Open what is shared with them |
| Shared with "Can view and edit" | Open and change that login. Cannot remove or share it |
| Shared with "Can view" | Open that login |
| Contractor | Only "Can view". Cannot add logins |

Admins and password managers also see the logins employees add: they are company property. The add form says so.

## Screen

- **Logins**: the list. Admins and managers can tick several and share them with several people in one step, view or view and edit, optionally with a last day. The person gets a notification.
- **Who has access**: person by person, with one button to take everything back (including logins they added).
- **Removed**: removed logins can be restored.
- **Password managers** (admins only).
- The add/edit form can generate a 20-character password.

## Access ends

- When an admin or password manager removes it (one login, or every login of that person).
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

`server/src/modules/vault/`, `server/src/lib/secretBox.js`, `client/src/pages/vault/`, tables `vault_entries`, `vault_grants`, `vault_events`, `vault_managers` (migrations `20261231970000_password_vault`, `20261231990000_password_vault_sharing`). Test: `server/tests/password-vault.test.js`.

## Later (planned, not built)

In the order suggested:

1. **Ask for access**: an employee sees the names (never the username or password) of logins they may request; an admin approves with a last day.
2. **Rotation reminders**: a "change every N days" setting per login, shown with the existing "Change this password" warning and notified to managers.
3. **Ask for the account password again** before showing or copying a password, so an unlocked laptop is not enough.
4. **Share with a team or department**, following joiners and leavers automatically.
5. **Import from Excel/CSV**, with the file never stored on the server.
6. **One-time codes (2FA)** kept with a login. This puts both factors in one place, so decide it deliberately.
7. **Exit checklist**: list the logins to change when a person's exit is started.
