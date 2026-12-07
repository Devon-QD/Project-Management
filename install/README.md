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

| Username        | Password         |
| --------------- | ---------------- |
| `administrator` | `Password123456` |

You are asked to choose a new password straight away. Then add people from
Settings → Users. On an upgrade no `administrator` account is added: sign in
as before.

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
