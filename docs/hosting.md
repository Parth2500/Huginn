# Hosting guide

How to run Huginn on a server, back it up and watch it. To work on the code, see the
[development guide](development.md).

## Start it

`docker-compose.prod.yml` runs the built app, the API and Postgres, listening on
`127.0.0.1:8080`. Copy `.env.prod.example` to `.env.prod`, fill it in, then:

```bash
podman compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Phones need HTTPS. On a home machine, [Tailscale Serve](https://tailscale.com/kb/1312/serve)
gives an address only your own devices can reach: `sudo tailscale serve --bg 8080`. Put that
address in `HUGINN_URL` and run the command above again. A domain later is the same step.

To start again after a reboot with rootless Podman:
`systemctl --user enable --now podman-restart.service` and `loginctl enable-linger`
(that service only restarts containers whose policy is `always`).

## Reports

People can report messages, profiles and groups. To choose who reads the reports (in
*Settings → Reports*), name a moderator:

```bash
podman compose -f docker-compose.prod.yml --env-file .env.prod exec api node dist/moderators.js add <username>
```

`remove <username>` takes it back, and without arguments it lists them.

## Backups

```bash
scripts/backup.sh                    # the database and the photos, to ~/huginn-backups/huginn-<time>/
scripts/restore.sh --check latest    # try the newest backup in a throwaway database
scripts/restore.sh latest            # replace the live data with it (asks first)
```

Huginn keeps running during a backup, and stops briefly during a restore. The newest 14
backups are kept (`KEEP=30 scripts/backup.sh` keeps 30). To back up every night, run it
once by hand, then add a line like this with `crontab -e` (rootless Podman needs the first setting):

```
0 4 * * * XDG_RUNTIME_DIR=/run/user/$(id -u) /path/to/Huginn/scripts/backup.sh >> ~/huginn-backups/backup.log 2>&1
```

- A backup contains everyone's messages and isn't encrypted. Only your user can read the folder.
- Copy backups to another machine too: one on the same disk is lost with it.
- `.env.prod` isn't included. Keep a copy: without its keys, push notifications have to be turned
  on again in every browser.
- To move to a new machine, start Huginn there first, then restore.
- A restore keeps the data it replaced as a database called `huginn_before_<time>`, and prints how
  to delete it. Sign-ins go back too: a device signed out since the backup is signed in again.

## Metrics

The hosted API serves [Prometheus](https://prometheus.io) metrics on
`http://127.0.0.1:9464/metrics`, for this machine only:
[what they are](huginn/architecture.md#13-operations). Elsewhere they are off until
`METRICS_PORT` is set; `METRICS_HOST` (default `127.0.0.1`) is the address to listen on.
