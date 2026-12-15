# BuktiBayar — Invoices with Verifiable On-Chain Payment Proof (Stellar Testnet)

**BuktiBayar** ("proof of payment" in Indonesian) lets Indonesian freelancers and creators
send an invoice as a single link, get paid in XLM on Stellar, and prove the payment to
anyone with a transaction hash that is verified directly against Horizon — no screenshots,
no "trust me, I already transferred", no backend, no account signup.

Built for **Stellar Hacks: Full Orbit** (SDF / DoraHacks). The UI is in Bahasa Indonesia,
mobile-first (designed and tested at 412px width for low-end Android phones), and clearly
labelled **TESTNET** everywhere.

## The problem

Freelancers and small creators in Indonesia routinely get paid via bank/e-wallet transfers
and then argue over blurry transfer screenshots, which are trivial to fake. There is no
cheap, shared, tamper-proof receipt both sides can check. Stellar settles in ~5 seconds
for a fraction of a cent, and every payment is publicly verifiable — exactly the receipt
layer this workflow is missing. BuktiBayar turns that into a link you can send on WhatsApp.

## What it does

1. **Create invoice** — recipient name, Stellar address (`G...`), amount in XLM, note.
   The invoice is encoded into the URL hash (`#/invoice/<base64url-json>`), so the link
   *is* the invoice: copy it, or send it via WhatsApp. No server stores anything.
2. **Pay invoice** — the payer opens the link, creates a testnet wallet in the browser
   (keypair generated locally, secret kept only in `localStorage`, with loud warnings
   never to use real funds), funds it for free via Friendbot, and pays. The payment
   transaction carries the invoice ID (e.g. `BB-DEMO24`) as its **memo**, binding the
   on-chain payment to the invoice. The app shows the tx hash, a shareable proof link
   (`#/verify/<hash>`), and a stellar.expert explorer link.
3. **Verify proof** — anyone pastes a tx hash; the app fetches the transaction and its
   operations straight from Horizon testnet and displays status (success/failed), amount,
   sender, recipient, memo (invoice ID), ledger, fee, and time in WIB (Asia/Jakarta).
   The data comes from the network, not from the payer, so it cannot be forged.
4. **Check balance** — look up any `G...` address's testnet balances via Horizon.

## Proof it works (real testnet)

`npm test` runs an end-to-end test against the **live Stellar testnet**: it creates two
fresh keypairs, funds both via Friendbot, round-trips an invoice through the URL-hash
encoding, submits a memo-tagged XLM payment, then verifies the proof from Horizon
(status, memo, sender, recipient, amount, asset) and checks the recipient balance
increased by exactly the invoice amount.

Latest run (15 Dec 2026, see [`TEST-RESULT.md`](TEST-RESULT.md)): **ALL CHECKS PASSED**
against the live testnet. Both accounts were funded 0 → 10,000 XLM by Friendbot, a
12.5 XLM payment with memo `BB-E2E91` landed on-chain — tx
[`78ee7934…87d0`](https://stellar.expert/explorer/testnet/tx/78ee7934cd35e41e18a1210c1163ce71086c82c54698cdb2eccaaff79b4c87d0)
(ledger 6262732) — Horizon verification matched status, memo, sender, recipient,
amount and asset, and the recipient balance increased exactly 10,000 → 10,012.5 XLM.

## Run it

Static site, no build step. The Stellar SDK browser bundle is vendored (pinned
`@stellar/stellar-sdk` 17.5.0, Apache-2.0) so the app works on any static host:

```bash
# any static server works, e.g.
python3 -m http.server 4173
# open http://127.0.0.1:4173
```

End-to-end test (Node 18+):

```bash
npm install
npm test
```

## Architecture

```
index.html + styles.css + app.js     UI (Bahasa Indonesia, mobile-first, no framework)
vendor/stellar-sdk.min.js            @stellar/stellar-sdk 17.5.0 browser bundle (pinned)
test/e2e-testnet.mjs                 Real-testnet E2E test (Node)
        │
        ├── Horizon testnet  https://horizon-testnet.stellar.org
        │     loadAccount · submitTransaction · transactions · operations
        ├── Friendbot        https://friendbot.stellar.org  (free testnet funding)
        └── stellar.expert   explorer links for every tx / account
```

Design choices:

- **No backend, no database, no signup.** Invoice state lives in the URL hash, the wallet
  lives in the payer's browser, and the proof lives on-chain. The whole app can be hosted
  as three static files.
- **Memo = invoice ID.** Stellar text memos (≤28 bytes) are the cheapest possible binding
  between an off-chain invoice and an on-chain payment; verification checks it explicitly.
- **Verification reads from Horizon, never from the payer.** Amount, parties, memo, and
  status are rendered from the network response only.
- **Honest testnet labelling.** A persistent TESTNET badge and warning banner; secret-key
  import is explicitly testnet-only. Moving to mainnet later is a network-passphrase +
  Horizon URL change, but that is intentionally out of scope for this hackathon build.
- **Validation up front.** `StrKey` address checks (including a specific warning if a user
  pastes a secret `S...` key into the recipient field), amount parsing with ≤7 decimals,
  and human-readable Indonesian error messages for unfunded accounts, bad hashes, etc.

## Screenshots

| Create invoice (mobile) | Pay invoice (mobile) | Create invoice (desktop) |
|---|---|---|
| ![Create invoice](screenshots/01-buat-invoice-mobile.png) | ![Pay invoice](screenshots/02-bayar-invoice-mobile.png) | ![Desktop](screenshots/04-buat-invoice-desktop.png) |

## Roadmap (post-hackathon)

- Mainnet mode with Freighter / WalletConnect signing instead of in-browser keys
- IDR-denominated invoices via a Stellar anchor / stablecoin (e.g. USDC) with live rate
- QR code for the invoice link, PDF receipt export, payment-status polling on the invoice page
- Soroban escrow option: client locks funds, release on delivery confirmation

## License

MIT for BuktiBayar code. The vendored Stellar SDK remains Apache-2.0
(see `vendor/LICENSE-stellar-sdk.txt`).
