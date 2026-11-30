# Host firewall (Ubuntu 10.1.1.40)

Hardens the PM-TU office/VPN host so **app :3001**, **Portainer :9443**, and **SSH :22** are not open to the public internet. The machine **moves between two sites**, so rules allow **RFC1918 private ranges** instead of a single office `/26`.

## Policy

| Setting | Value |
| --- | --- |
| Default incoming | **deny** |
| Default outgoing | **allow** |
| Default routed | **deny** (Docker published ports still filtered in `DOCKER-USER`) |
| Allowed sources | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` |
| Allowed ports | TCP `22`, `3001`, `9443` |

UFW rules cover **INPUT** (SSH and defense-in-depth). Docker publishes `3001` and `9443`, so those ports also need **`DOCKER-USER`** rules in `/etc/ufw/after.rules` (Docker bypasses UFW INPUT for published ports).

Comments and rules must stay **ASCII-only** — UFW can fail with `UnicodeEncodeError` if `after.rules` contains non-ASCII characters.

## Verify

```bash
sudo ufw status verbose
sudo iptables -L DOCKER-USER -n -v --line-numbers

curl -fsS http://127.0.0.1:3001/api/health
curl -fsS http://10.1.1.40:3001/api/health
# From another RFC1918 host on the LAN/VPN:
ssh <user>@10.1.1.40
```

Expect: UFW **active**, default deny incoming; DOCKER-USER RETURNs for RFC1918 on ctorigdstport 3001/9443 then DROP; health JSON OK from LAN.

## Add a VPN CIDR later

When the VPN overlay subnet is known (example `10.8.0.0/24`):

```bash
# UFW INPUT (SSH + defense in depth)
sudo ufw allow from 10.8.0.0/24 to any port 22 proto tcp comment 'SSH VPN'
sudo ufw allow from 10.8.0.0/24 to any port 3001 proto tcp comment 'PM-TU app VPN'
sudo ufw allow from 10.8.0.0/24 to any port 9443 proto tcp comment 'Portainer VPN'
sudo ufw reload
```

Also add matching lines in `/etc/ufw/after.rules` inside the `BEGIN PM-TU DOCKER-USER` block **above** the DROP lines (ASCII only):

```
-A DOCKER-USER -p tcp -m conntrack --ctorigdstport 3001 -s 10.8.0.0/24 -j RETURN
-A DOCKER-USER -p tcp -m conntrack --ctorigdstport 9443 -s 10.8.0.0/24 -j RETURN
```

Then `sudo ufw reload` and re-check `iptables -L DOCKER-USER -n`.

If the VPN already uses an address inside `10.0.0.0/8`, `172.16.0.0/12`, or `192.168.0.0/16`, no extra CIDR is required.

## Lockout recovery

1. **Current SSH sessions** usually survive enable (UFW `RELATED,ESTABLISHED` in `before.rules`). Prefer keeping one session open when changing rules.
2. **Console / IPMI / physical keyboard** on the host:
   ```bash
   sudo ufw disable
   # or loosen:
   sudo ufw allow from <your-ip>/32 to any port 22 proto tcp
   sudo ufw reload
   ```
3. Backup of stock `after.rules` (pre-PM-TU block): `/etc/ufw/after.rules.bak.*` — restore only if the Docker-user block is broken, then `sudo ufw reload`.

## Moving the host (login / URL impact)

Firewall RFC1918 rules survive a move between private LANs. **Browser login does not automatically follow the box:**

- Session cookies bind to the **hostname/IP the user typed**. If users bookmark `http://10.1.1.40:3001` and that address only exists at site A, at site B they need **VPN into that network** **or** a reachable IP/DNS name at site B.
- After a new public/LAN URL, update Portainer env **`NEXT_PUBLIC_APP_URL`** and **`PM_TU_ACTION_ORIGINS`**, then **rebuild** the app image (`NEXT_PUBLIC_APP_URL` is a build ARG). Tell users to update bookmarks.
- **Auth secrets and Postgres volumes move with the machine** — user passwords are not reset by relocating the host.

## Related

- App deploy: [`PORTAINER_DEPLOYMENT.md`](../PORTAINER_DEPLOYMENT.md)
