# Deployment guide

## Vercel

[The public viewer](https://lausanne-live.vercel.app/) uses the hosted Vite build and the Python function in `api/city.py`. Vercel builds from main. The deployment bundles the read-only regional timetable and leaves the route geometry on the CDN. Weather tiles travel with the weather snapshot so that playback works across function instances. The browser polls the city snapshot every 30 seconds and the weather maps every five minutes while the page is visible. The Docker build retains its streaming connection.

Verify the public health, weather, departures and journey endpoints after deployment. Provider backoff is per running function instance, so a busy deployment with many cold starts can require a shared ingestion service. No traffic key or measured transit feed is included. Only simulated road traffic is enabled by default. Neither listed public camera has an authorized embedded player.

## Local deployment

The [Compose configuration](../compose.yaml) runs one non-root, read-only Linux application container with a temporary filesystem for runtime work. It serves the compiled Vite build and FastAPI on container port 8000. The host maps it to loopback port 8090. A read-only mount provides the regional GTFS index. The build context excludes credentials, scratch data, installed dependencies and generated Cesium bundles. Rebuilding uses the npm and uv lockfiles.

From the extracted project directory in PowerShell or a Linux shell run

```
docker compose config --quiet
docker compose up --build -d --wait
docker compose ps
```

A healthy container means that the API responds. Check the actual feed statuses at [/api/health](http://127.0.0.1:8090/api/health). A failed provider does not make the whole deployment unhealthy. The loopback service remains running until stopped with `docker compose down` or Docker Desktop is shut down.

## Authorized public host

The source ZIP distributes the application for local use. The steps below describe an optional, operator-controlled installation on a separate host. The proxy configuration has not been issued a certificate or tested against a public domain.

1. On a Linux host with Docker Engine, Docker Compose v2 or newer and Caddy 2, extract the source archive under an operator-owned directory. Keep the final path to `compose.yaml` as the working directory. Retain data/gtfs.sqlite. For user IDs mapped by Docker, grant read and directory traversal permission to the timetable file and its parent.
2. Configure optional values in `.env` on the server, restrict its permissions to the operator, and keep the default loopback port. Run the three local deployment commands above. Check `curl -fsS http://127.0.0.1:8090/api/health` and `curl -N --max-time 15 http://127.0.0.1:8090/api/stream`. The latter intentionally times out after 15 seconds. Expect an initial data event and another event within ten seconds.
3. Point the chosen hostname at the host, open inbound TCP 80 and 443 and ensure Caddy owns these ports. On a dedicated host with no existing sites, use the provided [Caddyfile](../deploy/Caddyfile). On a shared host, merge its site block into the managed configuration. Replace the example hostname with the authorized name.

```sh
export LAUSANNE_DOMAIN=live.example.org
sed 's/{$LAUSANNE_DOMAIN}/'"$LAUSANNE_DOMAIN"'/g' deploy/Caddyfile > Caddyfile.production
caddy validate --config ./Caddyfile.production --adapter caddyfile
sudo install -m 0644 Caddyfile.production /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
curl -fsS "https://$LAUSANNE_DOMAIN/api/health"
curl -fsS "https://$LAUSANNE_DOMAIN/" | grep 'Lausanne Live'
```

4. Caddy terminates HTTPS and forwards to loopback with streaming enabled. Check the certificate in the browser, the redirect from HTTP and the live indicator on the public hostname. Run `BASE_URL="https://$LAUSANNE_DOMAIN" npm run smoke` from a test machine with Chrome and the project dependencies. Verify the share URL, attribution, public tile access and reconnection after a container replacement.
5. Keep one ingestion worker per deployment. Multiple replicas multiply provider requests and break the affinity of in-memory radar URLs. Before scaling, separate polling from delivery and use shared snapshots, media storage, rate budgets and a fan-out channel. For persistent spatial history, evaluate PostGIS against the provider-specific retention rights. Set alerting on individual stale statuses over multiple intervals. Do not log request query strings or authorization headers.
6. For the next release, keep the previous source bundle and timetable. Extract into a separate release directory, copy the protected server configuration separately, rebuild with the same Compose project name and repeat the checks. For rollback rerun the prior bundle's Compose command. Compare the feed version with the Swiss publication after rollback. Keep the data source credits and all ODbL derivative downloads accessible.

## Provider configuration

- **Swiss GTFS-RT** uses `SWISS_GTFS_TOKEN` with a matching current GTFS database. Follow [the release-matching and refresh instructions](transport.md). Replace the file atomically. Recreate the service to reload new environment variables.
- **Aircraft** uses the public adsb.lol tier by default. Set `ADSB_LOL_KEY` and `ADSB_LOL_FEEDER=true` only with a confirmed feeder or sponsor allowance. Do not add unapproved OpenSky credentials.
- **TomTom** uses `TOMTOM_KEY` plus `TOMTOM_DISPLAY_ALLOWED=true` after verifying the display rights, map compatibility, quota and account terms. Seven sample queries every five minutes can use 2,016 requests per day. Do not enable this on an unapproved account. Neither public traffic coverage nor recording permission was verified.
- **Cameras** remain hidden in the viewer. Set `DISABLED_WEBCAMS=palud,bessieres` to withdraw both. The [review file](webcams.md) explains the additional review needed before enabling an external player. Never package private evidence in the browser or a distributable archive.
