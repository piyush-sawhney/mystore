# PWA capabilities and native-feeling roadmap

Most micro-merchants in India use Android Chrome. The rule we follow: build
the core workflow on **universal** browser capabilities, then layer
**Android-only superpowers** behind feature detection so iPhone and desktop
users degrade cleanly.

## Where we are today

| Capability | Status in the app |
|---|---|
| Installable PWA (`manifest`, standalone) | Done - `vite.config.ts` manifest, icons and app shortcuts (New Order, Add Expense, Customers). |
| Offline read + outbox (signed-in) | Not implemented - the service worker (`frontend/src/sw.ts`) precaches the app shell only (no runtime API caching), and the IndexedDB `cache`/`drafts`/`outbox` stores in `offline/db.ts` have no callers and no flusher yet, so signed-in reads/writes fail offline. The no-account local counter (next row) is fully on-device. |
| Local-first no-account mode | Done - the whole counter runs in the browser until you sign in. |
| File/photo input + client-side compression | Done - up to 4 photos per item, compressed to WebP before upload. |
| Web Share API | Done on the order tracking page (falls back to copying the link). |
| Receipt / GST invoice printing (`@media print`) | Done - A4 and 80mm styles in `tokens.css`. |
| Deep links into New Order / Expense / Customer | Done - `/app/orders?new=1`, `/app/money?new=1`, `/app/customers?new=1`, `/app/items?new=1`. |
| Push notifications | Done - Settings → App enables Web Push (VAPID key served by `/settings`); `sw.ts` shows the notification and deep-links on tap. |
| Custom install prompt | Done - `beforeinstallprompt` captured in `lib/install.ts` with an Install card in Settings; iOS Safari gets the "Share → Add to Home Screen" card. |
| Badging API (`navigator.setAppBadge`) | Done - the workspace shell badges pending requests + payment claims. |
| Screen Wake Lock | Done - the tracking page holds the screen awake while the UPI QR is shown. |
| Contact Picker API | Done - "Import from contacts" in Add Customer on Android Chrome. |
| Web Share Target | Not implemented - share a photo from the gallery into "new item". |
| Background Sync | Not implemented - and there is no foreground outbox flusher yet either (see "Offline read + outbox" above). |
| Passkeys / WebAuthn | Implemented (migration 0053): passwordless PWA sign-in and step-up confirmation for payout UPI changes, via `/auth/passkey/*` and the Settings security section. |

## Universal first (all platforms)

- **Install**: custom install button on Chromium; on iOS show a two-step
  "Share → Add to Home Screen" card instead of a dead button.
- **Push**: Web Push + VAPID. On iOS it only works for installed PWAs and must
  be enabled by an explicit button tap.
- **Camera**: `<input type="file" accept="image/*" capture="environment">`
  already gives a camera on mobile and a file picker on desktop.
- **Share**: `navigator.share` when present, clipboard copy otherwise.
- **Print**: `window.print()` + the print stylesheet, no server PDFs.

## Android Chrome superpowers (feature-detect, hide elsewhere)

```ts
if ("contacts" in navigator) { /* Contact Picker */ }
if ("wakeLock" in navigator) { /* keep the QR screen awake */ }
if ("setAppBadge" in navigator) { /* icon badge */ }
```

Contact Picker, Share Target and Background Sync are Chromium-only; iOS and
desktop simply do not render those affordances.

## Loose ends worth closing

1. **Password reset**: done - `/auth/password/forgot` + `/auth/password/reset`
   with SMTP delivery (also used for platform GST receipts). Google sign-in
   stays prominent for one-tap access.
2. **DPDP compliance**: legal pages and a self-serve "Export & delete my
   account" flow are in place (anonymises PII, keeps anonymised GST billing
   records for the statutory period). Still open: purging the merchant's
   media objects from R2/local storage as part of that cascade.
3. **Shop QR poster**: done - `/tools/shop-qr-poster`, the UPI bill maker and
   the in-app canvas poster/status generator.
4. **Niche starter pages**: `/for-bakers`, `/for-tiffins`, `/for-tutors`,
   `/for-services` that prefill sample draft items at signup - still open.

## Phase 3 (when variants roll out): option photos from the shared gallery

Never build a separate uploader per option. Most options (500 g / 1 kg,
S / M / L, 30 / 60 min) do not need their own photo, and uploading per option
duplicates files across Red-S, Red-M, Red-L. Instead:

- Let the merchant tap an optional thumbnail chip on a variant row to pick one
  of the item's existing gallery photos (`catalog_item_variants.media_id`).
- On the storefront, tapping a variant switches the carousel to the linked
  photo; variants without a photo leave the gallery untouched.
