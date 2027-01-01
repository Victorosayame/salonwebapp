# SPEC 0007 Phase 2B configuration and verification checklist

Status: prepared for a separate assignment. No Phase 2B provider request or dashboard change has been performed. Phase 2A uses simulated provider responses. This checklist does not authorize live collection.

## Configuration

Use a dedicated Paystack TEST merchant for the approved business. Inject secrets through the deployment secret manager. Never paste keys, checkout capabilities, guest grants, signatures or raw customer payloads into reports, logs or version control.

| Variable | Required value |
| --- | --- |
| `PAYMENTS_ENABLED` | `true` after configuration review |
| `PAYMENTS_BUSINESS_ID` | Exact existing approved business ObjectId, lowercase 24 hex characters |
| `PAYSTACK_MERCHANT_CONFIG_ID` | Stable operator assigned identifier for that merchant and mode, 1 to 64 letters, digits, underscores or hyphens |
| `PAYSTACK_MODE` | `TEST` |
| `PAYSTACK_SECRET_KEY` | That merchant's `sk_test_...` secret, never a live key |
| `PAYSTACK_WEBHOOK_SECRETS_JSON` | JSON array of one to four `{ "keyId": "whk_...", "secret": "whsec_..." }` entries issued for that merchant and mode |
| `PAYSTACK_CALLBACK_URL` | `https://<approved-frontend-host>/`, same origin as `FRONTEND_ORIGIN`, no configured query or fragment |
| `PAYMENTS_PROVIDER_IO_ENABLED` | Keep `false` during configuration checks; set `true` only under explicit Phase 2B authorization |
| `PAYMENTS_WORKER_ENABLED` | Keep `false` until webhook and verification setup is approved; then `true` for the controlled test worker |
| `FRONTEND_ORIGIN` | Exact approved HTTPS frontend origin |
| `DEFAULT_BUSINESS_SLUG` | Slug of the same business as `PAYMENTS_BUSINESS_ID` |
| `GUEST_ACCESS_TOKEN_CURRENT_KID`, `GUEST_ACCESS_TOKEN_KEYS_JSON` | Existing server booking keyring, preserve current rotation and revocation procedures |
| Existing auth, MongoDB and proxy variables | Preserve validated deployment configuration, TLS and replica set transactions |

Payment configuration defaults to disabled when absent. Enabling payments with incomplete configuration fails startup with a sanitized message. Provider I/O and worker execution are independent default false switches. TEST and LIVE require matching API key prefixes and separate bindings and signing secrets. A mode or merchant change must never repurpose existing unresolved payment records. Resolve their evidence under the original binding before cutover.

## Dashboard and endpoints

1. Confirm the Paystack test dashboard belongs to the approved merchant. Record the merchant identifier and the selected TEST environment without credentials.
2. Enable the documented timestamped signing contract and securely retrieve its key ID and signing secret. Configure both rotation keys during overlap. Do not substitute the legacy `X-Paystack-Signature` contract. If the dashboard cannot provide the approved contract, stop and report the incompatibility.
3. Set test webhook URL to `https://<approved-api-host>/api/v1/payments/provider/webhook`. Verify public TLS, proxy body preservation, no compression or JSON rewriting, and request size enforcement. The endpoint uses `Paystack-Signature`, original JSON bytes and a five minute timestamp window. Synchronize server clocks.
4. Set callback to the exact `PAYSTACK_CALLBACK_URL`. The public home page is a neutral return destination for this backend increment. It does not mark payment success or display a completed checkout. Test clients obtain protected payment status separately.
5. Confirm background processing ownership, restart recovery, database connectivity, safe error logging and operator access to quarantined receipts and financial review records. Run the dedicated process with `npm.cmd run start:payments-worker --workspace=salon-api` after building. The API process never starts this worker. Run one controlled worker initially. Receipt and payment leases allow competing processes without duplicate financial effects.

The transport and signature contract follow [Paystack webhooks](https://paystack.com/docs/payments/webhooks/), [transaction API](https://paystack.com/docs/api/transaction/) and [verification guidance](https://paystack.com/docs/payments/verify-payments/). Recheck those official contracts before the external test session.

## Commands and controlled test evidence

First rerun deterministic verification from the repository root. These commands never call Paystack:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --runTestsByPath test/payments.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run build
```

For retaining transaction verification, use only the existing dedicated URI loaded from the ignored local environment file, never the application URI. From `backend`:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE='salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED='1'
$env:NODE_ENV='test'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/payments-integration-persistence.e2e-spec.ts test/payments-persistence.e2e-spec.ts
```

Only after separate authorization for external TEST transactions, use the application API. Supply an existing fictional appointment with an email and an unexpired guest grant through local shell variables. Do not echo grants or response checkout capabilities into shared logs:

```powershell
$paymentHeaders = @{ Origin=$env:FRONTEND_ORIGIN; 'Idempotency-Key'=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)); 'X-Appointment-Access-Token'=$appointmentGrant }
$paymentBody = @{ appointmentReference=$appointmentReference; depositSelection='REQUIRED' } | ConvertTo-Json
$checkout = Invoke-RestMethod -Method Post -Uri "$apiOrigin/api/v1/payments/provider/initialize" -ContentType 'application/json' -Headers $paymentHeaders -Body $paymentBody
# Open the returned hosted checkout privately and use Paystack documented test instruments only.
$paymentStatus = Invoke-RestMethod -Method Get -Uri "$apiOrigin/api/v1/public/appointments/$appointmentReference/payment-status" -Headers @{ 'X-Appointment-Access-Token'=$appointmentGrant }
```

Record sanitized request IDs, TEST mode, business and merchant binding, integer expected amount, successful receipt persistence, authoritative verification outcome, single ledger effect, resulting appointment status and retaining index/checksum postflight. Prove duplicate delivery, signature expiry and rotation, mismatch quarantine, timeout recovery, optional deposit, manual confirmation and expiry behaviour against the real test provider. Observe actual status transitions and timestamps; a callback or dashboard screenshot alone is insufficient. Retain no card data, API credentials or unnecessary personal data.

## Release gates

Phase 2B cannot close production readiness by itself. Preserve the four existing gates: HTTPS browser and accessibility evidence, configured live Resend verification, production authentication audit retention approval, and coordinated deployment and rollback rehearsal. Payment release also needs merchant approval and LIVE separation, external gateway verification evidence, operational clock/signature rotation checks, TLS callback/webhook reachability, worker/recovery monitoring, named operator ownership and rolling drain, unresolved money procedures, financial record retention and privacy handling approval, and Phase 5 transactional notification outbox integration before production financial writers are enabled. Refund execution remains Phase 3. No automatic refund or cancelled appointment resurrection is authorized.
