# Sign in with Microsoft 365 (Entra ID) or Google

From 1.43.0 people can sign in with their work account instead of a
password. The app uses OpenID Connect with the authorization code flow and
PKCE, checks the ID token's signature against the provider's published keys,
and then signs the person in to the account with the same email address.

Nothing changes until the settings below are in the install's environment
(`stack.env` beside `docker-compose.production.yml`, or the Portainer stack's
environment). Settings → Security shows what the install has, the exact
redirect URI to register, and anything missing.

## Before you start

- The app must be reached over **HTTPS with a host name**, for example
  `https://projects.contoso.com`. Entra and Google refuse `http://` redirect
  addresses other than `localhost`, so a plain `http://10.1.1.40:3001` install
  needs the HTTPS front door (Caddy) and a DNS name first.
- Set `PM_TU_PUBLIC_URL` to that address. The redirect URI is built from it,
  and it must match what you register character for character.

## Microsoft Entra ID (Microsoft 365)

In the [Entra admin centre](https://entra.microsoft.com), as an Application
Administrator or Global Administrator:

1. **Identity → Applications → App registrations → New registration.**
   - Name: the app's name as people should see it on the consent screen.
   - Supported account types: **Accounts in this organizational directory
     only (Single tenant)**.
   - Redirect URI: platform **Web**, address
     `https://projects.contoso.com/api/auth/oidc/microsoft/callback`
     (your `PM_TU_PUBLIC_URL` followed by `/api/auth/oidc/microsoft/callback`).
   - Register.
2. On the app's **Overview**, copy the **Application (client) ID** and the
   **Directory (tenant) ID**.
3. **Certificates & secrets → Client secrets → New client secret.** Pick an
   expiry (put a reminder in the calendar: sign-in stops when it expires) and
   copy the secret's **Value** straight away; Entra shows it only once.
4. **API permissions**: the default `User.Read` (Microsoft Graph, delegated)
   is enough; the app also asks for `openid`, `profile` and `email`. Choose
   **Grant admin consent for <your organisation>** so people are not asked.
5. Optional, to set roles from groups: **Token configuration → Add groups
   claim → Security groups**, and tick **Group ID** for the ID token. Copy the
   **Object ID** of each group you want to map (Identity → Groups → All
   groups). If people are in more than 200 groups Entra leaves the claim out;
   in that case use **Groups assigned to the application** instead and assign
   the groups under Enterprise applications → the app → Users and groups.
6. Optional, to let only some people in: Enterprise applications → the app →
   **Properties → Assignment required? Yes**, then assign people or groups
   under **Users and groups**. Others are stopped at Microsoft's sign-in page.
7. Optional, multi-factor: a Conditional Access policy that requires MFA for
   this app. When Entra has done multi-factor sign-in, the app does not ask
   for its own 6-digit code as well (the token says `amr: mfa`).

Then add to the install's environment and restart the app container:

```env
PM_TU_PUBLIC_URL=https://projects.contoso.com
OIDC_MICROSOFT_TENANT_ID=<Directory (tenant) ID>
OIDC_MICROSOFT_CLIENT_ID=<Application (client) ID>
OIDC_MICROSOFT_CLIENT_SECRET=<client secret value>
```

The tenant must be your own: `common`, `organizations` and `consumers` are
refused, so nobody from another organisation can sign in.

## Google Workspace

In the [Google Cloud console](https://console.cloud.google.com) for a project
in your Workspace organisation:

1. **APIs & Services → OAuth consent screen**: user type **Internal**.
2. **Credentials → Create credentials → OAuth client ID**, type **Web
   application**, authorised redirect URI
   `https://projects.contoso.com/api/auth/oidc/google/callback`.
3. Copy the client ID and secret into the environment:

```env
OIDC_GOOGLE_CLIENT_ID=<client ID>
OIDC_GOOGLE_CLIENT_SECRET=<client secret>
OIDC_ALLOWED_DOMAINS=contoso.com
```

Only Google accounts whose email Google has verified can sign in. Set
`OIDC_ALLOWED_DOMAINS` for Google: without it only people who already have an
account here can use it, and nobody is created automatically.

## Who gets in, and with which roles

| Setting | What it does |
| --- | --- |
| `OIDC_ALLOWED_DOMAINS` | Email domains that may sign in this way, e.g. `contoso.com, contoso.co.tt`. Empty: any address in your tenant (Microsoft). |
| `OIDC_AUTO_CREATE=1` | Someone with no account here gets one on first sign-in, with roles from their groups, else `OIDC_DEFAULT_ROLE`. Off (the default): an administrator adds people first under Settings → Users, by email. |
| `OIDC_DEFAULT_ROLE` | Role for new people whose groups map to none, e.g. `Viewer`. Without it, people with no mapped group are not created. |
| `OIDC_GROUP_ROLES` | Group object IDs to roles: `<group id>=Project Manager; <group id>=Viewer`. At every sign-in a person in mapped groups gets exactly those roles, so moving them between groups in Entra changes their roles here the next time they sign in. People in no mapped group keep the roles set here. |
| `OIDC_REQUIRE_GROUP=1` | Nobody signs in this way unless they are in a mapped group. |
| `OIDC_PASSWORD_LOGIN=admins` | Only administrators may still sign in with a password (to get back in if Microsoft or Google is down or the secret expired). Everyone else must use the button, so someone disabled in Entra cannot use an old password here. |

Role names are the ones under Settings → Roles. A mapping to a role that does
not exist is ignored. The last administrator is never demoted by a group
change.

## What people see

The sign-in page shows **Sign in with Microsoft** (and Google) above the
password form. After signing in at Microsoft they come back to the page they
were trying to open. If something is wrong they come back to the sign-in page
with the reason, for example "There is no account for alex@contoso.com here
yet. Ask an administrator to add you."

Every attempt is in the sign-in log (Settings → Audit) with the provider and
the reason it failed; accounts created and roles changed from groups are in
the audit log.

## Checking it

1. Settings → Security: the card says "On", lists the redirect URI(s), and no
   problems in red.
2. In a private window open the app, choose **Sign in with Microsoft**, sign
   in, and check you land on Projects as yourself.
3. With `OIDC_PASSWORD_LOGIN=admins`, a non-administrator's password is
   refused with "Sign in with Microsoft instead".

## Limits

- One Microsoft tenant per install (the app is installed per customer).
- Signing out of the app does not sign you out of Microsoft or Google.
- Someone disabled in Entra keeps any session they already have here until it
  ends (12 hours); delete their account under Settings → Users (it is kept
  deactivated when they have history) to end it
  sooner.
- Group changes apply at the person's next sign-in, not immediately.
