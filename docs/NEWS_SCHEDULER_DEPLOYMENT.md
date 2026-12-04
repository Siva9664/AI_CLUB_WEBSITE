# Daily news scheduler

The repository includes a systemd oneshot service and timer. The timer is configured for **05:00 every day in `Asia/Kolkata`**. It invokes `server/scripts/collect-news.js`, which calls the application's authenticated internal collection endpoint. It does not connect directly to PostgreSQL or run migrations.

## Release requirements

- The API must be deployed with an approved, enabled source and a random `NEWS_CRON_SECRET` of at least 32 characters.
- The timer host's protected `/etc/ai-club/production.env` must contain the same `NEWS_CRON_SECRET` and an HTTPS-only `NEWS_API_ORIGIN` consisting of the API origin (scheme and host, no path or query).
- Do not put either value in a `VITE_` variable, source control, or a command argument.
- A source still defaults to disabled. Review the source permission and attribution before enabling it through News Management.

## Candidate host checks

```bash
sudo systemd-analyze calendar '*-*-* 05:00:00 Asia/Kolkata'
sudo install -o root -g root -m 0644 deploy/systemd/ai-club-news-collect.service /etc/systemd/system/
sudo install -o root -g root -m 0644 deploy/systemd/ai-club-news-collect.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ai-club-news-collect.timer
sudo systemctl list-timers ai-club-news-collect.timer
```

Run those commands only after the normal backup, isolated migration and release gate pass. The unit files have **not** been installed or enabled on a server by this implementation.

## Verify and roll back

For a deliberate post-release smoke run, use the unit and inspect the service journal and News Management collection history:

```bash
sudo systemctl start ai-club-news-collect.service
sudo systemctl status ai-club-news-collect.service
sudo journalctl -u ai-club-news-collect.service --since today
```

Disable scheduled collection without changing the web service:

```bash
sudo systemctl disable --now ai-club-news-collect.timer
```

A successful local build or a checked-in timer file does not verify DNS, TLS, source availability, host timezone data, credentials, or an actual scheduled execution.
