# Mail Explorer

CloudFuze developer tool for looking into Outlook (Microsoft Graph) and Gmail / Google Workspace data.
Everything sits behind sign-in for **@cloudfuze.com** accounts (password + a code sent by email), with roles,
fine-grained permissions, an Admin console and an activity log.

## The two consoles

| Console | Who sees it | What it is |
|---|---|---|
| **📮 Postman** | everyone who has been given it (regular users by default) | the Mail Explorer: Outlook / Gmail users, folders, messages, calendars, contacts, filters, exports — plus **Admin clouds** (below) |
| **🛡️ Admin console** | admins only | Overview · Users (create / edit / disable / reset password / delete / roles / permissions) · Activity log |

A regular user sees **only Postman**. An admin sees both. Admins only get the Admin-console powers the owner ticked for them.

## Project layout

```
mail-explorer/
├─ server.js                 starts the web server and wires everything together
├─ server/
│  ├─ config.js              reads .env
│  ├─ db.js                  SQLite database: tables, automatic upgrades, queries
│  ├─ security.js            passwords, sign-in sessions, one-time codes, email sending, throttling
│  ├─ users.js               ALL the rules: roles, permissions, who may manage whom, the owner
│  ├─ routes-auth.js         sign-up, sign-in, codes, forgot password, change password
│  ├─ routes-admin.js        Admin console API
│  └─ routes-clouds.js       safe relay used by "Admin clouds"
├─ scripts/admin.js          command-line admin (everything the Admin console does, plus extras)
├─ public/
│  ├─ login.html             sign-in / create account / forgot password
│  ├─ index.html             the app page
│  ├─ css/app.css
│  ├─ js/shell.js            navigation, permissions, theme, dialogs (loaded first)
│  ├─ js/app.js              the Postman console = Mail Explorer (only sent to people who have it)
│  ├─ js/admin.js            the Admin console (only sent to admins)
│  └─ logo.png
└─ package.json  .env.example  .gitignore  README.md
```

## Run it locally (VS Code)

Needs **Node.js 22.13 or newer** (`node -v`).

1. **File → Open Folder…** → the `mail-explorer` folder, then open the terminal (**Ctrl + `**).
2. `npm install`
3. `cp .env.example .env` (Windows: `copy .env.example .env`). The defaults are fine for testing.
4. `npm start`, then open **http://localhost:3000**.
5. **Create account** with `sairaj.kanigicharla@cloudfuze.com` (the owner address). With no `SMTP_HOST` set, the 6-digit code is
   **printed in the terminal** where the server is running — type it in. You are now the owner and see both consoles.

Stop with Ctrl + C. `npm run dev` restarts automatically when server files change.

### Upgrading an existing install
Extract the new zip **over** the same folder (your `.env` and `data/` are not in the zip, so they stay), run `npm install`
again, and start. The database upgrades itself: accounts, passwords, sign-ins and the activity log are kept; old admins
keep full access; the old "member" role becomes "user". Old `.env` lines that are no longer used (`SIGNUP_CODE`,
`ADMIN_EMAILS`) are ignored.

## Who can do what

* **Owner** (`OWNER_EMAIL`): always an active admin with full access. Only the owner can **change roles and permissions**.
  Nobody can demote, disable, delete or reset the owner — not even an admin with every permission.
  (If the owner ever forgets the password: `npm run admin -- reset-password <email>` on the server machine.)
* **Everyone signs up as a regular user.** There is no "sign up as admin" or "sign in as admin" anywhere. The owner makes
  someone an admin in **Admin console → Users → Edit**: choose *Admin*, then *Full access* or *Custom* and tick:

| Permission | Allows |
|---|---|
| Postman console | open the Mail Explorer |
| View users | see the users list |
| Create users | add regular users |
| Edit users | rename, enable / disable, reset passwords, sign out everywhere (regular users only) |
| Delete users | remove regular users |
| View activity log | see sign-ins, exports and admin actions |

  Changes apply on the person's very next click. A delegated admin can only manage **regular users**, never other admins
  or the owner, and can never give anyone more power.
* The Admin console hides buttons a person may not use, and the **server checks every request again**.

## Sign-in codes (OTP)

Sign-up, sign-in and password reset all use a 6-digit code (valid 10 minutes, 5 tries, then it is cancelled).
Codes are emailed through SMTP (`SMTP_*` in `.env`); without `SMTP_HOST` they are printed in the server terminal instead.
`OTP_ON_LOGIN=false` makes sign-in password-only. `ALLOW_SIGNUP=false` lets only admins create accounts.

## Admin clouds (inside the Postman console)

Instead of pasting a token you can load your admin accounts from a URL:

1. Open **Postman → ☁️ Admin clouds**, enter the **Admin clouds URL** and **your bearer token** for it, press **Load clouds**.
2. Your Outlook and Gmail admin accounts are listed (filter by type, search by email).
3. Press **🔑 Generate token** on one: the token is placed in the normal token box and the users are fetched — exactly as if
   you had pasted it. The normal token boxes above/below still work as before.

How the token is asked for is under **Advanced**: *Token address* (`{id}`, `{email}`, `{type}` are filled in; empty = the clouds URL +
`/{id}/token`) and *Method* (GET / POST). The list may be a plain list or wrapped (`data`, `clouds`, `items`, `result`…); the token may be
`access_token`, `accessToken`, `token`… or plain text. If your service answers differently, the error message shows exactly what came back.

The server makes these calls for the browser (so CORS cannot block them). Safety: https only, private / internal addresses refused (also
after redirects and DNS tricks), only GET / POST, nothing stored. Limit it further with `RELAY_ALLOWED_HOSTS=*.cloudfuze.com`.
The bearer token and generated tokens live only in the page's memory and are never logged.

## Command line (everything in one file)

```
npm run admin -- help
npm run admin -- list --role admin
npm run admin -- create asha@cloudfuze.com --name "Asha Rao"
npm run admin -- set-role asha@cloudfuze.com admin --perms users.view,activity.view,postman.use
npm run admin -- set-perms asha@cloudfuze.com --full
npm run admin -- disable asha@cloudfuze.com
npm run admin -- audit --hours 24 --action login_failed
npm run admin -- import-users people.csv --dry-run
```
It works directly on the database (so only someone with access to the machine can use it) and follows the same rules as the website.
`scripts/admin.js` starts with the full list of commands; open it to read them.

## Database (`data/app.db`)

`users` (role, permissions) · `sessions` · `audit_log` · `otp_codes` (hashed, short-lived). Passwords are salted scrypt hashes; session tokens and
codes are stored hashed. Mail tokens, bearer tokens and mailbox contents are **never** stored. View it with the VS Code extension
**SQLite Viewer** (open `data/app.db`) or read the activity log in the Admin console.

## Putting it on a server
`NODE_ENV=production` (needs `SMTP_HOST`; cookies become `Secure`, so serve it over HTTPS), `HOST=0.0.0.0`, `TRUST_PROXY=true` behind a proxy.
Maintained by knvsrajkumar.