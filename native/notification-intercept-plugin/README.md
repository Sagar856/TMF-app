# MINARTH Native Notification Intercept Plugin

This is a hand-authored Capacitor Android plugin that is merged into the
generated `android/` project by CI (see `scripts/patch-android.mjs` and
`.github/workflows/build-apk.yml`). It is **not** committed inside `android/`
directly because that folder (including the binary Gradle wrapper jar) is
generated fresh by `npx cap add android` during the build, which is far more
reliable than hand-crafting a full native Android project by hand.

## What it does

`TmfNotificationListenerService` is an Android `NotificationListenerService`.
Once the user grants the special system "Notification Access" permission
(`requestNotificationAccess()` in `src/services/notificationListener.ts` deep
links them straight to that settings screen), Android calls
`onNotificationPosted()` **in real time** every time any app on the phone
(GPay, PhonePe, Paytm, the stock SMS app, bank apps, etc.) posts a
notification — including transaction alerts.

The service checks an exact package allowlist, bank sender IDs for SMS apps,
and completed-payment wording with a positive amount. Promotional messages,
OTPs, payment requests, scheduled and failed payments are rejected. Group
summaries are ignored to avoid re-importing aggregated notifications.
`TransactionEligibility.java` mirrors the TypeScript eligibility policy;
shared regression fixtures cover both. Gmail bank-payment notification previews
are processed only after enabling the separate Settings switch; the listener
cannot read the full mailbox or text omitted by Android's notification.
Recognized bank statement or payment-due previews raise a separate statement
alert instead of creating a payment. Statement-file import is not provided.

Direct UPI capture is **curated**, not universal. Examples are Google Pay,
PhonePe, Paytm, Amazon Pay (Indian shopping app; payment-specific previews,
not retail orders), BHIM, CRED, MobiKwik, Navi and super.money. Unknown posting
packages are ignored even if they mention UPI or register a `upi://pay` intent.
Payments made with another app can still surface through a supported bank SMS.
To extend direct support, verify the issuer's Android package, add its exact ID
to `TransactionEligibility.java` and `transactionEligibility.ts`, and supply
sanitized success/non-payment fixtures. Do not match package prefixes or trust
the app name in notification text. For an SMS conversation, only its latest
message is inspected. PNB's `Dt … to … thru UPI:….Bal INR …` format uses the
transaction timestamp, not the balance or fraud-report phone number.

Before creating a card or queue item, Android remembers exact deliveries and
matching reference/amount/currency/direction receipts in a bounded private
index. Without a shared reference, one UPI bank message can pair with one
supported payment-app alert within 60 seconds when amount, currency, direction
and normalized merchant agree. Conflicting references or account suffixes,
multiple candidates, missing merchants and same-source repeats are not paired
by this heuristic. Two unrelated opposite-source alerts with indistinguishable
details cannot be told apart with certainty. JS checks references on replay
and Add; it doesn't pair by merchant again or discard identical text alone.
With a JDK on PATH, `node --import tsx --test src/utils/nativePaymentCapture.test.ts`
also exercises the production Java filter, card summary and pairing logic.

Accepted alerts are committed to private SharedPreferences independently of
the Activity/WebView. `InterceptedPaymentStore` posts Android notifications with a lavender
structured expanded card and separate Add, Category, Description and Ignore
controls. Category and Description use separate inline replies; Ignore appears
beside Description in the expanded card because Android's system action row
supports at most three actions. The Ignore control is a rounded, outlined
button. Replies persist without adding the payment or changing the raw bank
notification. Category input is limited to 100 characters and description to
200. On Add, Category text takes priority over Description; a blank Category
uses the entered Description. Both use `notificationCategorization.ts` and the
shared category rules against existing direction-valid categories/subcategories.
Meal words (lunch/dinner/breakfast) and merchants such as Zomato/Swiggy resolve
locally without model inference. Both foreground and background Add call
`prepareNotificationAdd`: a clear reply or an accepted, valid suggested category
is saved as the user's decision and isn't later replaced by merchant inference.
Model startup does not delay saving.
Category/subcategory name matching uses the user's current choices, not a
fixed destination; Shopping can match Shopping & Tech or a Shopping subcategory.
Conflicting topics/categories are not resolved by choosing the first match.
Unmatched or ambiguous replies no longer block Add. The atomic payment save
retains the parser category; its native receipt carries a category-review request
until JavaScript durably imports it into owner-scoped device storage. Receipt
replay never adds or debits a second payment. After save, a separate private
notification offers **Save**: this Activity PendingIntent opens Pending review
after unlock, not `PaymentActionReceiver` or the Add worker. The user can select
an existing category/subcategory and Save there. MINA processes queued replies
when the app is unlocked, enabled/installed and financial sync is ready; locked
or closed apps retain the job rather than running inference. Disabled/failed
MINA leaves manual review available. Missing notification permission leaves
the durable in-app review. Native review actions survive restart and are
acknowledged only after the unlocked UI opens. Revision checks protect intervening
edits and deleted transactions; the category update never changes balances.
The entered description becomes the transaction
title, and category is saved in the transaction category column.
The expanded error area allows four lines. Tap the notification body or open
the app's notification bell to inspect pending payments and choose a category
using Edit; retry Add after correcting it.
Add uses an immutable broadcast PendingIntent and a unique WorkManager job,
without launching an Activity or bypassing the app's PIN/biometric screen.
A separate application-context WebView loads only the bundled background entry
and reuses the production TypeScript payment parser and transaction mapper.
The existing verified Supabase session must still belong to the capture's owner.
The `add_notification_payment` RPC inserts the transaction and updates its
account balance atomically; transaction IDs make retries idempotent, including
after a process dies between the cloud commit and native receipt persistence.
The resulting transaction/account receipt is committed to private native storage
and reconciled with the app on its next resume. It is not an Add confirmation
deferred until the user opens the app.
After a committed receipt, the worker posts a short amount/category toast on
the main thread without launching an Activity. Retry receipts omit that
confirmation; Android may restrict background toast visibility.

**Deployment requirement:** run `supabase_background_payments.sql` after the
latest `supabase_schema.sql`, then build/install the updated APK. Missing schema,
offline service or expired sign-in leaves the notification visibly retryable;
it is never dismissed as a successful save. WorkManager retries automatically,
and Add can restart a failed attempt. Android scheduling, connectivity and OEM
restrictions can delay completion; force-stop prevents workers until Android
allows the app to run again.

Category, Description and Ignore remain broadcasts and never launch the app.
Tapping the notification body opens the app after unlock for review; Ignore is
persisted by a non-exported receiver without opening the app. The bridge
checks the full pending queue for the selected payment; an empty queue or
unknown payment ID is not reported as a successful action. The bridge
replays captures on startup/resume and forwards live events. JavaScript
persists its pending queue before handling actions or resolving native entries.
Original notification timestamps are preserved; transaction details stay
private on the lock screen.
Opening the body does not auto-cancel the alert. Session recovery preserves
the owner-scoped queue; explicit sign-out/account deletion clear it. Bridge
configuration waits for authentication and cloud settings hydration.

For an unknown four-digit account suffix, a separate owner-scoped notification
offers Add, Edit and Ignore. Add and Edit open a prefilled form after unlock;
Ignore dismisses only the account suggestion, not the payment. Detection uses
the last hydrated local account list and is not proof that the account is new.
The form checks the current list again before saving. Suggestions and ignored
suffixes are stored locally and are cleared with the native queue.

Detected category type/category are displayed using
`res/raw/payment_category_rules.json`, also consumed by the JavaScript
classifier. The inline Category action accepts text rather than opening a
category dropdown; tap the notification body for further review in the app.

The notification-only Java summary is not the authoritative transaction parser.
Missing details show "Review in app"; JavaScript still parses the original
message. A purple M is used in the card and as the large icon. Android requires
a monochrome small-icon mask and controls its tint and the surrounding shell.
Exact layout, available space and collapsed appearance depend on Android/OEM.
Service and permission lookups use AndroidX compatibility APIs to retain the
app's API 22 minimum. Notifications and inline replies use NotificationCompat
and RemoteInput compatibility support; notification channels are created only
on Android 8+. Automatic listener rebinding is requested only on Android 7+;
older versions log the disconnection and depend on Android reconnecting the
listener (the user may need to toggle Notification Access). Verify notification
actions and capture on API 22 as well as a current Android device.
Only the explicit RemoteInput PendingIntent is mutable; other actions remain
immutable and the broadcast receiver is non-exported.

With location tagging enabled and foreground precise/approximate permission
already granted, capture checks for a last-known position within two minutes
of the payment timestamp. It does not request background permission or run
continuous tracking. Native geocoding enriches saved coordinates asynchronously;
the bridge forwards that update along with descriptions. Foreground replay
may locate recent payments, but never tags old payments with current position.
Android background restrictions can leave payments without a location.
Captured coordinates are retained even if tagging is later disabled, and the
editor never substitutes save-time GPS for an SMS capture. The `captureLocation`
bridge persists recent foreground fallback coordinates into the native queue,
without overwriting an earlier fix. Missing historical positions cannot be
recreated.

Native configuration follows the interceptor and push-notification switches.
Notification Access and Android 13+ display permission must both be granted.
Normal backgrounding does not require a foreground service or the app Activity.
Force-stop, revoked access, hidden SMS notification text, notification-disabled
source apps, and manufacturer battery/autostart restrictions can prevent delivery.
This does not read the SMS inbox, recover missing notifications, authenticate
bank senders, or support background interception on web/iOS.

Rebuild/install the APK after changes: `npm run cap:sync`, then
`node scripts/patch-android.mjs`, then build with Gradle.
The patch declares both WorkManager and AndroidX concurrent-futures, whose
`CallbackToFutureAdapter` completes the asynchronous background save worker.
Device verification: send real bank/UPI alerts with the app open, backgrounded, screen off and after
swiping its Activity away; confirm a single pending capture, three system
actions and Ignore in the expanded card. Test inline Category and Description
while the app is closed, then Add; test Ignore without opening, Edit then
cancel/save, Add with the Activity absent,
unmatched replies saving promptly, the separate saved-record Save notification,
unlock and category selection without a second debit, process death between
cloud commit and receipt import, and intervening edits/deletions during inference,
duplicate Add taps, offline failures/reconnection, expired sign-in, account
switches and app-resume reconciliation without duplicate balance changes,
permission denial, and rejected promotional/OTP/request/failed messages.

## Files

- `NotificationInterceptPlugin.java` — the `@CapacitorPlugin`-annotated
  bridge exposing `isPermissionGranted`, `requestPermission`, and emitting the
  `notificationReceived` event to JS.
- `TmfNotificationListenerService.java` — the actual
  `NotificationListenerService` implementation.
- `TransactionEligibility.java` — native source and completed-payment filter.
- `InterceptedPaymentStore.java` — durable captures, settings and system alerts.
- `AccountSuggestionStore.java` — independent owner-scoped account prompts.
- `PaymentNotificationDetails.java` — display-only payment summary.
- `PaymentActionReceiver.java` — durable, non-exported Add, Category,
Description and Ignore receiver.
- `res/layout/payment_notification.xml` — expanded purple notification card.
- `AndroidManifestSnippet.xml` — the exact `<uses-permission>` and `<service>`
  entries that `scripts/patch-android.mjs` inserts into the generated
  `android/app/src/main/AndroidManifest.xml`.

## Why "Notification Access" instead of reading raw SMS?

Android's `RECEIVE_SMS`/`READ_SMS` permissions are heavily restricted by
Google Play policy (only the user's default SMS/dialer app may declare them).
`NotificationListenerService` + the "Notification Access" special permission
is the standard, Play-Store-compliant way for a non-default-SMS-app to
observe bank/UPI transaction alerts (which arrive as notifications from the
banking app itself, or from the phone's SMS/messaging app), without needing
to become the default SMS handler.
