# Installing EdgeProjects

One download installs EdgeProjects on a new machine or upgrades the copy
already there.

## What you need

- A 64-bit Intel/AMD Linux machine (Ubuntu 22.04 or 24.04 recommended),
  8 GB RAM or more, 20 GB free disk.
- Docker with the Compose plugin. If Docker is missing, the installer offers
  to install it (needs internet for that step only).

## Install or upgrade

```bash
tar -xzf edgeprojects-<version>-linux-amd64.tar.gz
cd edgeprojects-<version>-linux-amd64
sudo ./install.sh
```

The installer decides by itself:

| On the machine                            | What happens |
| ----------------------------------------- | ------------ |
| Nothing (new machine)                      | New install with fresh secrets and an empty database. |
| An earlier EdgeProjects (any version)      | Database backed up, old app replaced by this version. Settings, people, passwords and projects are kept. |

Open the address it prints (by default `http://<machine IP>:3001`).

### First sign-in on a new install

Sign in as `administrator` with the password the installer shows at the end.
Every install gets its own random password. It is shown **once** and not
stored, so write it down.

You are asked to choose a new password straight away. Then add people from
Settings → Users. On an upgrade no `administrator` account is added: sign in
as before.

Lost the password before the first sign-in? This prints a link that works
once and lets you choose one:

```bash
sudo docker exec pm-tu-app node scripts/ops/new-customer-admin.mjs --email administrator@edgeprojects.local --name Administrator
```

## Updates

New versions are published on GitHub. Each install checks every six hours
and shows a new version in **Settings → Updates** (Admins also see a dot on
Settings). **Nothing installs until an Admin presses Install update.** The
updater then downloads the version, checks it, backs up the database and
installs it; the app is offline for a minute or two. If the new version
doesn't start, the previous one is started again.

The updater is the systemd timer `edgeprojects-updater` (runs
`/opt/edgeprojects/updater.sh` every 30 seconds; it only acts on a request
from the app). Its log per update is in `/opt/edgeprojects/logs/`. To turn
off the check entirely, add `PM_TU_UPDATE_CHECK=off` to `stack.env` and run
`install.sh` again.

## Options

```bash
sudo ./install.sh --port 80                      # another web port (new installs)
sudo ./install.sh --url http://pm.example.local  # the address people type (new installs)
sudo ./install.sh --yes                          # no questions
```

A newer version is never replaced by an older one unless you pass
`--allow-downgrade`.

## Where things are

- `/opt/edgeprojects/stack.env` — settings and secrets. Keep a copy somewhere safe.
- `/opt/edgeprojects/backups/` — database backups taken before each upgrade.
- Docker volumes `pm-tu-pgdata` (database) and `pm-tu-data` (uploaded files).
  Never delete them; `docker compose down` and reinstalling keep them.

Restore a pre-upgrade backup:

```bash
sudo docker exec -i pm-tu-postgres pg_restore -U pmtu -d pmtu --clean --if-exists < /opt/edgeprojects/backups/<file>.dump
```
