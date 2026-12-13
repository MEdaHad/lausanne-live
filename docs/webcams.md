# Webcam availability

Reviewed 13 December 2026. Neither of the historical Place de la Palud and Pont Bessières listings has a confirmed working, authorized in-app feed. The public viewer omits camera pins, external player actions, webcam menu entries and directory redirects. The landmark names remain searchable as 3D locations. Camera listings contribute nothing to the live-source count.

The legacy API catalogue is retained to preserve server compatibility. No public UI requests it. The isolated player component refuses link-only listings. See [server validation](../server/cameras.py) and [fixture checks](../tests/webcam-smoke.mjs). There are no currently enabled players.

Before a future activation, verify operator permission for the deployment domain, use, privacy review, expiry, origin and attribution. Verify actual media playback within the application. An iframe load event by itself gives no proof that a cross-origin video can play. Any denial, stale frame or playback failure must remove the action without offering an external redirect.
