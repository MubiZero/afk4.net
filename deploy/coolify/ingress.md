# Coolify Ingress & Rate-Limiting Recipes

Coolify ships with Traefik as the cluster ingress. The recipes below cover:

1. **Hosting the Platform Control SPA** (`src/AFK4.PlatformControl.Web`) on
   `platform.afk4.net` (production) and `platform.staging.afk4.net` (staging).
2. **Ingress-level rate-limiting** on public Platform API endpoints that accept
   connection, invite, or install credentials with no prior auth handshake:
   - `POST /api/operator-connections/resolve`
   - `POST /api/account-activation/organization-owner`
   - `POST /api/organizations/{organizationId}/install/auth/discover` (matched via `PathPrefix` or path regex)
   - `POST /api/organizations/{organizationId}/install/auth/enroll`
   - `POST /api/install/code/enroll`

Every recipe below is a Traefik label set you paste into the Coolify
application's **Network ▸ Labels** field (or, for compose-based services, into
the `labels:` map). The labels assume the Coolify default entrypoint name
(`https`). Rename if your install differs.

## 1. Platform Control SPA

Build the SPA image from the repo root using
[`deploy/coolify/platform-control.Dockerfile`](./platform-control.Dockerfile). The
runtime container listens on port `8080`, serves `dist/` with SPA fallback,
and exposes `/healthz` for the container probe.

Set `VITE_PLATFORM_API_BASE_URL` at build time to the environment's API
(`https://api.afk4.net` for production, `https://api.staging.afk4.net` for
staging). The bundle exposes the `/admin/*` Platform Control routes and
`/account-activation`.

Shared Coolify settings:

| Setting | Value |
| --- | --- |
| Build context | repository root |
| Dockerfile path | `deploy/coolify/platform-control.Dockerfile` |
| Exposed port | `8080` |
| Health path | `/healthz` |

Traefik labels (replace `<platform-host>` with `platform.afk4.net` or
`platform.staging.afk4.net`):

```yaml
- traefik.enable=true
- traefik.http.routers.afk4-platform-control.rule=Host(`<platform-host>`)
- traefik.http.routers.afk4-platform-control.entrypoints=https
- traefik.http.routers.afk4-platform-control.tls=true
- traefik.http.routers.afk4-platform-control.tls.certresolver=letsencrypt
- traefik.http.services.afk4-platform-control.loadbalancer.server.port=8080
```

## 2. Rate-limit the public Platform API endpoints

Both endpoints below are public on purpose: the slug pair / setup code / invite
code is the credential. 128 bits of entropy on the invite code makes a brute
force impractical, but ingress-level rate-limiting is still the right defense
against a misbehaving Organization Admin loop or a noisy scraper, and it caps the
audit-log write rate on the `tenancy.operator_connection.resolve` action.

The first two paths (`resolve` and `organization-owner`) have no limit inside the
API itself: without these labels they are not limited at all.

Add the labels below to the **Platform API** Coolify application. They define
one shared Traefik middleware and attach it to dedicated
router whose `rule` is restricted to the target path. The default Platform API
router (which serves everything else) keeps its existing labels untouched.

```yaml
# Rate-limit middleware: at most 30 requests per minute per source IP, with a
# burst of 10 to absorb the Organization Admin retry-on-typo flow. Tune the average /
# burst pair if real-world traffic needs more headroom.
- traefik.http.middlewares.afk4-public-ratelimit.ratelimit.average=30
- traefik.http.middlewares.afk4-public-ratelimit.ratelimit.period=1m
- traefik.http.middlewares.afk4-public-ratelimit.ratelimit.burst=10
- traefik.http.middlewares.afk4-public-ratelimit.ratelimit.sourcecriterion.ipstrategy.depth=1

# Router 1: /api/operator-connections/resolve
- traefik.http.routers.afk4-api-resolve.rule=Host(`<api-host>`) && Path(`/api/operator-connections/resolve`) && Method(`POST`)
- traefik.http.routers.afk4-api-resolve.entrypoints=https
- traefik.http.routers.afk4-api-resolve.tls=true
- traefik.http.routers.afk4-api-resolve.tls.certresolver=letsencrypt
- traefik.http.routers.afk4-api-resolve.middlewares=afk4-public-ratelimit
- traefik.http.routers.afk4-api-resolve.service=afk4-platform-api
- traefik.http.routers.afk4-api-resolve.priority=200

# Router 2: /api/account-activation/organization-owner
- traefik.http.routers.afk4-api-invite-accept.rule=Host(`<api-host>`) && Path(`/api/account-activation/organization-owner`) && Method(`POST`)
- traefik.http.routers.afk4-api-invite-accept.entrypoints=https
- traefik.http.routers.afk4-api-invite-accept.tls=true
- traefik.http.routers.afk4-api-invite-accept.tls.certresolver=letsencrypt
- traefik.http.routers.afk4-api-invite-accept.middlewares=afk4-public-ratelimit
- traefik.http.routers.afk4-api-invite-accept.service=afk4-platform-api
- traefik.http.routers.afk4-api-invite-accept.priority=200

# Router 3: /api/organizations/{organizationId}/install/auth/discover
- traefik.http.routers.afk4-api-install-discover.rule=Host(`<api-host>`) && PathRegexp(`^/api/organizations/[0-9a-fA-F-]+/install/auth/discover$`) && Method(`POST`)
- traefik.http.routers.afk4-api-install-discover.entrypoints=https
- traefik.http.routers.afk4-api-install-discover.tls=true
- traefik.http.routers.afk4-api-install-discover.tls.certresolver=letsencrypt
- traefik.http.routers.afk4-api-install-discover.middlewares=afk4-public-ratelimit
- traefik.http.routers.afk4-api-install-discover.service=afk4-platform-api
- traefik.http.routers.afk4-api-install-discover.priority=200

# Router 4: /api/organizations/{organizationId}/install/auth/enroll
- traefik.http.routers.afk4-api-install-enroll.rule=Host(`<api-host>`) && PathRegexp(`^/api/organizations/[0-9a-fA-F-]+/install/auth/enroll$`) && Method(`POST`)
- traefik.http.routers.afk4-api-install-enroll.entrypoints=https
- traefik.http.routers.afk4-api-install-enroll.tls=true
- traefik.http.routers.afk4-api-install-enroll.tls.certresolver=letsencrypt
- traefik.http.routers.afk4-api-install-enroll.middlewares=afk4-public-ratelimit
- traefik.http.routers.afk4-api-install-enroll.service=afk4-platform-api
- traefik.http.routers.afk4-api-install-enroll.priority=200

# Router 5: /api/install/code/enroll
- traefik.http.routers.afk4-api-install-code-enroll.rule=Host(`<api-host>`) && Path(`/api/install/code/enroll`) && Method(`POST`)
- traefik.http.routers.afk4-api-install-code-enroll.entrypoints=https
- traefik.http.routers.afk4-api-install-code-enroll.tls=true
- traefik.http.routers.afk4-api-install-code-enroll.tls.certresolver=letsencrypt
- traefik.http.routers.afk4-api-install-code-enroll.middlewares=afk4-public-ratelimit
- traefik.http.routers.afk4-api-install-code-enroll.service=afk4-platform-api
- traefik.http.routers.afk4-api-install-code-enroll.priority=200
```

Notes:

- `priority=200` is higher than the default router Coolify generates (which is
  typically `1`), so these path-specific routers win the match for those exact
  paths. The rest of the API traffic continues to flow through the catch-all
  router unchanged.
- `Method(`POST`)` keeps preflight `OPTIONS` requests on the default router
  so they don't count against the rate limit.
- `sourcecriterion.ipstrategy.depth=1` tells Traefik to trust the immediate
  upstream's `X-Forwarded-For` (Coolify's edge). Bump the depth if you front
  Coolify with a CDN or a second proxy.
- Replace `letsencrypt` with whatever cert resolver name your Coolify install
  registered if you customised it.
- If you need to verify the limit is firing without producing real audit
  spam, hit the `resolve` endpoint in a loop with `curl -i -d '{}'`: you
  should see HTTP 429 once the burst is exhausted.

## Client address inside the API

The API has its own per-IP limits (staff sign-in, PIN reset, player public
routes, the install throttle). Behind Traefik the TCP peer is Traefik itself,
so the API resolves the real client from `X-Forwarded-For` in
`UseForwardedHeaders` (`Platform/Http/TrustedProxies.cs`) before any limiter
runs:

- the header is honoured only from a peer inside a trusted network: by default
  loopback and the private ranges Docker networks use (`10.0.0.0/8`,
  `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10`);
- only one hop is trusted (`ForwardLimit = 1`): Traefik overwrites the header
  with the address it saw, so a chain sent by the client is ignored;
- a request that reaches the container from a public address keeps that
  address: a forged header cannot move it into someone else's bucket.

Narrow the trusted networks to the Coolify proxy network once you know it:

```text
ForwardedHeaders__KnownNetworks__0=10.0.1.0/24
```

Do not publish the API container port on the host. If it were reachable
directly from the internal network, any host there could claim any client
address. If a CDN is ever put in front of Traefik, the one-hop rule no longer
holds; revisit `ForwardLimit` and the Traefik `ipstrategy.depth` together.

## Verification

After applying the labels (using `<platform-host>` / `<api-host>` for the target
environment):

1. `curl -I https://platform.staging.afk4.net/healthz` returns `200`.
2. `curl -I https://platform.staging.afk4.net/` returns `200` and the
   admin SPA shell.
3. Browser-smoke `/admin` and `/auth/accept-invite?code=invalid`.
4. From a single source IP, run `for i in $(seq 1 50); do curl -s -o /dev/null
   -w '%{http_code}\n' -X POST https://api.staging.afk4.net/api/operator-connections/resolve
   -H 'content-type: application/json' -d '{}'; done`. The first ~10 requests
   return 400 (validation), then the rest return 429 until the period rolls.
5. The same pattern applied to `/api/account-activation/organization-owner` should
   surface 429 after exhausting the burst.
6. Repeat the same burst check for `/api/install/code/enroll` and
   `/api/organizations/<organization-id>/install/auth/discover|enroll`; they
   should also return 429 after the shared burst is exhausted. The Platform API
   also applies an in-process per-source-IP backoff to `/api/install/*` and
   `/api/organizations/{id}/install/auth/*` so the public install flow still
   slows noisy callers if ingress labels are missing during a staging rehearsal.
