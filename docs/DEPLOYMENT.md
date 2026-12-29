# Deployment — AWS

Region: **us-east-1** (N. Virginia). Every resource carries the tag **`project = Liftsync`** (tags are case-sensitive — keep the spelling identical).

**Live:** https://44-215-19-13.sslip.io — demo login `demo@liftsync.app` / `liftsync-demo-2026`

Funded by AWS credits that **expire 17 March 2027**. Tear everything down in early March, before real billing starts.

---

## Architecture

```
                 internet
                    │  80 / 443 only — no SSH port
                    ▼
   ┌──────────── default VPC ────────────────────────┐
   │                                                 │
   │   EC2  (liftsync-ec2-sg)                        │
   │   Nginx ──▶ static React build                  │
   │         └─▶ /api → uvicorn (FastAPI, systemd)   │
   │                    │                            │
   │                    │ 5432, only from the EC2 SG │
   │                    ▼                            │
   │   RDS PostgreSQL 16 (liftsync-rds-sg)           │
   │   public access: OFF — no public IP at all      │
   └─────────────────────────────────────────────────┘
```

The database has no public IP. Its hostname resolves to a private `172.31.x.x` address, so nothing outside the VPC has a route to it — the security group is a second layer, not the only one.

---

## Resource inventory

| Resource | Name | Notes | Status |
| --- | --- | --- | --- |
| RDS PostgreSQL 16.15 | `liftsync-db` | db.t3.micro, 20 GiB gp2, single-AZ, public access off, us-east-1b, 1-day backups | ✅ created 2026-10-05 |
| Security group | `liftsync-rds-sg` | Single inbound rule: **5432 from `liftsync-ec2-sg`** | ✅ locked down 2026-10-05 |
| EC2 instance | `liftsync-api` | t4g.micro (Arm), Ubuntu 24.04, 10 GiB gp3 encrypted, CPU credits **Standard** | ✅ created 2026-10-05 |
| Security group | `liftsync-ec2-sg` | **80 and 443 only.** Port 22 removed 2026-10-06 — shell access is via Session Manager | ✅ locked down 2026-10-06 |
| Key pair | `liftsync-key` | ED25519, `~/.ssh/liftsync-key.pem`, mode 400, never committed | ✅ created 2026-10-05 |
| Elastic IP | `liftsync-eip` | `44.215.19.13`, attached to `liftsync-api`. **Bills even when unattached — release at teardown.** | ✅ 2026-10-06 |
| TLS certificate | Let's Encrypt | `44-215-19-13.sslip.io`; webroot, auto-renewed by `certbot.timer`, reloads Nginx via deploy hook | ✅ 2026-10-06 |
| IAM role | `liftsync-ec2-role` | `AmazonSSMManagedInstanceCore` + inline `liftsync-read-parameters` (Get* on `/liftsync/*` only). Attached to `liftsync-api`. | ✅ verified 2026-10-06 |
| OIDC identity provider | `token.actions.githubusercontent.com` | Lets AWS verify tokens signed by GitHub Actions | ✅ 2026-10-06 |
| IAM role | `liftsync-github-deploy` | Trust (`StringEquals`): `repo:DilpreetMann25@195808269/LiftSync@1312326376:ref:refs/heads/main` — GitHub's sub includes immutable owner/repo IDs, so a recreated lookalike repo can't assume it. Inline `liftsync-run-deploy`: `ssm:SendCommand` on `liftsync-api` only | ✅ first auto-deploy 2026-10-06 |
| SSM parameters | `/liftsync/*` | SecureString: `DATABASE_URL`, `JWT_SECRET_KEY`, `GEMINI_API_KEY`, `FIELD_ENCRYPTION_KEY` (encrypts users' Hevy keys; changing it makes them all reconnect) · String: `ENVIRONMENT`, `LLM_PROVIDER`, `AI_MODEL`, `DOMAIN` · Standard tier, `alias/aws/ssm` | ✅ created 2026-10-05 |

The RDS master password lives in the Passwords app, not in this repo. If lost, reset it via RDS → Modify.

**Shell access:** EC2 → Instances → `liftsync-api` → **Connect → Session Manager**. You arrive as `ssm-user`; run `sudo su - ubuntu`. No open port and no key file: access is your AWS login (with MFA), and every session is recorded in CloudTrail.

**SSH is closed** — no inbound rule for port 22. To reopen in an emergency, add a port-22 rule for your current IP to `liftsync-ec2-sg`; `~/.ssh/liftsync-key.pem` still works. Remove the rule again afterwards.

**Verified 2026-10-05:** from the EC2 box, `nc -zv <rds-endpoint> 5432` succeeds (the endpoint resolves to a private 172.31.x.x address). From a laptop, the same endpoint has no route — public access is genuinely off.

---

## Deploying

Everything the server needs is scripted in [`deploy/`](../deploy):

| File | Runs | Does |
| --- | --- | --- |
| `bootstrap.sh` | once per server | Packages, Node 22, swap, the `liftsync` system user, directories, RDS cert, clone |
| `deploy.sh` | every deploy | Pull `main`, install deps, fetch secrets, migrate, build frontend, restart, health check |
| `fetch-env.sh` | called by `deploy.sh` | Parameter Store → `/etc/liftsync/liftsync.env` (mode 640) |
| `liftsync.service` | systemd | Runs uvicorn on 127.0.0.1:8000 as `liftsync`, restarts on crash |
| `liftsync-demo-refresh.service` / `.timer` | systemd | Rebuilds the demo account every Monday, and once per deploy |
| `nginx-locations.conf` | Nginx | Shared routes: React build, `/api` and `/docs` proxied to uvicorn |
| `nginx-liftsync.conf` | Nginx | HTTP-only site, used until a certificate exists |
| `nginx-liftsync-https.conf.template` | Nginx | HTTPS site; `deploy.sh` fills in `${DOMAIN}` and uses it once the certificate exists |

**Fresh server:**

```bash
curl -fsSL https://raw.githubusercontent.com/DilpreetMann25/LiftSync/main/deploy/bootstrap.sh | sudo bash
sudo bash /opt/liftsync/app/deploy/deploy.sh
```

**Every deploy after that is automatic.** Push to `main` → GitHub Actions runs the tests → if green, the `deploy` job gets temporary AWS credentials via OIDC and uses SSM to run `REF=<tested commit> bash deploy.sh` on the server → smoke-tests the public URL. No AWS keys are stored in GitHub and no inbound port is used. See `.github/workflows/ci.yml`.

To deploy by hand (e.g. after changing a parameter in Parameter Store): `sudo bash /opt/liftsync/app/deploy/deploy.sh` on the server, or **Re-run jobs** on the latest green run in GitHub Actions.

**First production deploy: 2026-10-06**, commit `5b0ded3`. Migrations 0001–0003 applied to RDS; health check returned `{"status":"ok","database":"reachable","environment":"production"}`.

**Layout on the server:**

```
/opt/liftsync/app        git checkout — disposable, reset to origin/main on every deploy
/opt/liftsync/venv       Python environment (outside the checkout)
/etc/liftsync/           liftsync.env (secrets) + rds-global-bundle.pem
/var/www/liftsync/       built frontend, served by Nginx
```

**HTTPS (one-time, after `/liftsync/DOMAIN` is set and one deploy has run):**

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d "$DOMAIN" \
  --register-unsafely-without-email --agree-tos \
  --deploy-hook "systemctl reload nginx"
sudo bash /opt/liftsync/app/deploy/deploy.sh   # now picks the HTTPS config
sudo certbot renew --dry-run                   # proves renewal will work
```

Certbot only places certificates in `/etc/letsencrypt`; it never edits Nginx config, so deploys can't undo HTTPS. Renewal runs twice a day via `certbot.timer`, and the deploy hook reloads Nginx when a new certificate lands.

**The demo account refreshes itself** every Monday at 11:00 UTC and after every deploy. The seeded workouts are dated relative to when the script ran, so without this the plateau card disappears after about two weeks. It only ever touches `demo@liftsync.app`. From a Session Manager shell:

```bash
systemctl list-timers liftsync-demo-refresh    # when it runs next
sudo systemctl start liftsync-demo-refresh     # refresh now
sudo journalctl -u liftsync-demo-refresh -n 20 # what happened last time
```

**Day-to-day:**

```bash
sudo systemctl status liftsync        # is it running?
sudo journalctl -u liftsync -f        # live logs
sudo journalctl -u liftsync -n 100    # last 100 lines
```

---

## Account security

- **Root** has MFA and is not used day to day — only for account-level tasks (closing the account, payment method).
- **Everyday login:** `Admin_User` at `https://815935788960.signin.aws.amazon.com/console`, with MFA. `AdministratorAccess` comes from the `administrators` group, not a direct attachment.
- **No IAM access keys exist.** The server authenticates with its instance role, GitHub with OIDC, and humans through the console. Nothing needs a long-lived key, so none is created.
- IAM users can see Billing (enabled under Account → *IAM user and role access to Billing information*).

---

## Approximate monthly cost

| Item | ≈ USD / month |
| --- | --- |
| RDS db.t3.micro | 13.00 |
| RDS storage, 20 GiB | 2.30 |
| EC2 t4g.micro | 6.00 |
| Public IPv4 address | 3.65 |
| EC2 disk, ~10 GiB | 0.80 |
| **Total** | **≈ 26** |

Check **Billing → Credits** every couple of weeks. While credits cover charges the bill can read $0, so the zero-spend budget alarm may stay quiet — it guards real money, not credit burn.

---

## Teardown checklist (early March 2027)

Order matters: things that depend on others go first.

1. **EC2** → terminate `liftsync-api`. Confirm its disk (EBS volume) is deleted too.
2. **Elastic IP** (if one was allocated) → release it. An unattached Elastic IP still bills.
3. **RDS** → delete `liftsync-db`.
   - Final snapshot: skip it, or take it and delete the snapshot afterwards (snapshots bill for storage).
   - **Uncheck "retain automated backups"**.
4. **Security groups** → delete `liftsync-ec2-sg` and `liftsync-rds-sg`.
5. **SSM Parameter Store** → delete everything under `/liftsync/`.
6. **IAM** → delete roles `liftsync-ec2-role` and `liftsync-github-deploy`, then **Identity providers** → delete `token.actions.githubusercontent.com`. Free, but a leftover trust relationship is a security liability. IAM is global, so the tag search in step 8 may not list these.
   Then on GitHub: remove the deploy job from `ci.yml` (or it fails on every push) and delete the three Actions variables.
7. **EC2 → Key pairs** → delete `liftsync-key`.
8. **Resource Groups → Tag Editor** → search `project = Liftsync` in us-east-1. Expect zero results.
9. Next day: **Billing → Bills** forecast should be $0.00.
