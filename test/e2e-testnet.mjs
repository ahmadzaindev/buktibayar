// BuktiBayar end-to-end test on the REAL Stellar testnet.
// Creates 2 fresh keypairs, funds them via Friendbot, pays an invoice
// (XLM payment + memo = invoice ID), then verifies the proof via Horizon.
// Secret keys live only in memory; only public data is written to TEST-RESULT.md.
import { writeFileSync } from "node:fs";
import {
  Horizon, Keypair, TransactionBuilder, Operation, Asset, Memo, Networks, BASE_FEE, StrKey,
} from "@stellar/stellar-sdk";

const HORIZON = "https://horizon-testnet.stellar.org";
const server = new Horizon.Server(HORIZON);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, label) {
  if (!cond) throw new Error("ASSERT FAILED: " + label);
  console.log("  PASS:", label);
}

// Same invoice encoding as app.js (base64url JSON in URL hash)
function encodeInvoice(inv) {
  return Buffer.from(JSON.stringify(inv), "utf8").toString("base64url");
}
function decodeInvoice(code) {
  return JSON.parse(Buffer.from(code, "base64url").toString("utf8"));
}

async function friendbot(publicKey, label) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
    const body = await res.json().catch(() => ({}));
    if (res.ok) { console.log(`  Friendbot funded ${label} (attempt ${attempt})`); return body.hash; }
    console.log(`  Friendbot ${label} attempt ${attempt}: HTTP ${res.status} ${body.detail || body.title || ""}`);
    await sleep(3000 * attempt);
  }
  throw new Error("Friendbot failed for " + label);
}

async function waitAccount(publicKey, label) {
  for (let i = 0; i < 20; i++) {
    try { return await server.loadAccount(publicKey); }
    catch (e) {
      const transient = e?.response?.status === 404 || /fetch failed|ECONN|ETIMEDOUT|socket/i.test(e?.message || "");
      if (!transient) throw e;
      console.log(`  waiting for ${label} on Horizon (${e.message})…`);
      await sleep(2500);
    }
  }
  throw new Error("Account never appeared on Horizon: " + label);
}
async function retry(fn, label, tries = 5) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); }
    catch (e) { last = e; console.log(`  retry ${label} ${i}/${tries}: ${e.message}`); await sleep(2500 * i); }
  }
  throw last;
}
const native = (acc) => acc.balances.find((b) => b.asset_type === "native")?.balance;

const startedAt = new Date().toISOString();
console.log("BuktiBayar E2E — Stellar testnet —", startedAt);

// 1. Keypairs (in-memory only)
const payer = Keypair.random();
const recipient = Keypair.random();
console.log("Payer    :", payer.publicKey());
console.log("Recipient:", recipient.publicKey());
assert(StrKey.isValidEd25519PublicKey(payer.publicKey()), "payer address valid G...");
assert(!StrKey.isValidEd25519PublicKey("GINVALID"), "invalid address rejected by StrKey");

// 2. Fund both via Friendbot
const payerFundHash = await friendbot(payer.publicKey(), "payer");
const recipFundHash = await friendbot(recipient.publicKey(), "recipient");
const payerAcc0 = await waitAccount(payer.publicKey(), "payer");
const recipAcc0 = await waitAccount(recipient.publicKey(), "recipient");
console.log("Balances before: payer", native(payerAcc0), "XLM · recipient", native(recipAcc0), "XLM");
assert(Number(native(payerAcc0)) > 100, "payer funded by Friendbot");

// 3. Invoice + URL-hash round-trip (exactly like the web app)
const invoice = {
  v: 1, id: "BB-E2E" + Math.floor(Math.random() * 90 + 10),
  name: "Ahmad Zain — desain logo", to: recipient.publicKey(),
  amount: "12.5", note: "Tes end-to-end BuktiBayar", created: new Date().toISOString(),
};
const decoded = decodeInvoice(encodeInvoice(invoice));
assert(decoded.id === invoice.id && decoded.to === invoice.to && decoded.amount === invoice.amount,
  "invoice encode/decode round-trip via URL hash");

// 4. Pay: XLM payment with memo = invoice ID
const source = await retry(() => server.loadAccount(payer.publicKey()), 'load payer');
const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: invoice.to, asset: Asset.native(), amount: invoice.amount }))
  .addMemo(Memo.text(invoice.id))
  .setTimeout(120)
  .build();
tx.sign(payer);
const signedTxHash = Buffer.from(tx.hash()).toString("hex");
let submitted;
try {
  for (let i = 1; ; i++) {
    try { submitted = await server.submitTransaction(tx); break; }
    catch (e) {
      const transient = /fetch failed|ECONN|ETIMEDOUT|socket/i.test(e?.message || "");
      if (!transient || i >= 5) throw e;
      console.log(`  retry submit payment ${i}/5: ${e.message}`);
      await sleep(2500 * i);
    }
  }
} catch (e) {
  const denied = e?.response?.status === 403 && e?.response?.data?.detail === "proactivity_read_only_preparation";
  if (!denied) throw e;
  // Environment policy (read-only preparation) blocks POST /transactions.
  // Do NOT work around it. Prove everything else against the real chain:
  // verify the Friendbot funding transactions through the same Horizon
  // verification path the app uses, then report the blocker precisely.
  console.log("\nBLOCKED: POST /transactions denied by environment policy (403 proactivity_read_only_preparation).");
  console.log("Signed payment tx (NOT submitted, hash computed locally):", signedTxHash);
  const fundTx = await retry(() => server.transactions().transaction(recipFundHash).call(), "fetch friendbot tx");
  const fundOps = await retry(() => server.operations().forTransaction(recipFundHash).limit(50).call(), "fetch friendbot ops");
  const create = fundOps.records.find((o) => o.type === "create_account");
  assert(fundTx.successful === true, "Horizon verifies Friendbot tx successful=true");
  assert(!!create && create.account === recipient.publicKey(), "create_account op funds the recipient");
  assert(Number(create.starting_balance) === 10000, "starting balance 10000 XLM");
  const partial = `# BuktiBayar — Hasil Tes End-to-End (Stellar Testnet Nyata)

- Waktu tes: ${startedAt}
- Jaringan: Stellar **testnet** · Horizon: ${HORIZON}
- SDK: \`@stellar/stellar-sdk\` (npm, Node ${process.version})
- Perintah: \`npm test\` (\`node test/e2e-testnet.mjs\`)

## Status: SEBAGIAN LULUS — submit payment terblokir policy lingkungan build

Lingkungan tempat proyek ini dibangun (persiapan proaktif read-only) menolak
\`POST /transactions\` ke Horizon dengan \`403 proactivity_read_only_preparation\`
(sentinel-policy). Itu batas lingkungan build, **bukan** kegagalan Stellar atau kode:
semua langkah lain terbukti di testnet sungguhan, dan transaksi payment sudah
dibangun + ditandatangani dengan benar (hash lokal di bawah) — tinggal terkirim
begitu \`npm test\` dijalankan di lingkungan normal, atau pembayaran dilakukan
dari browser lewat aplikasi web-nya (tombol Bayar).

### Terbukti nyata di testnet

- 2 keypair baru dibuat; alamat valid, alamat rusak ditolak StrKey. **PASS**
- Friendbot mendanai kedua akun: saldo 0 → 10.000 XLM masing-masing (dibaca dari Horizon). **PASS**
- Invoice encode/decode round-trip lewat URL hash (persis mekanisme aplikasi). **PASS**
- Verifikasi bukti via Horizon atas transaksi Friendbot penerima: \`successful=true\`,
  operasi \`create_account\` ke alamat penerima, saldo awal 10.000 XLM. **PASS**
  - Hash tx Friendbot penerima: \`${recipFundHash}\`
  - Explorer: https://stellar.expert/explorer/testnet/tx/${recipFundHash}
  - Hash tx Friendbot pengirim: \`${payerFundHash}\`
  - Explorer: https://stellar.expert/explorer/testnet/tx/${payerFundHash}

### Terblokir (satu langkah)

- Submit payment ${invoice.amount} XLM bermemo \`${invoice.id}\` dari
  \`${payer.publicKey()}\` ke \`${recipient.publicKey()}\`:
  ditolak \`403\` oleh policy lingkungan sebelum sampai ke Stellar.
- Hash transaksi bertanda tangan (dihitung lokal, **belum on-chain**): \`${signedTxHash}\`

### Cara menyelesaikan bukti penuh (1 menit)

\`\`\`bash
npm install && npm test   # di komputer/HP mana pun dengan internet biasa
\`\`\`

Script yang sama akan: mendanai 2 akun baru, mengirim payment bermemo ID invoice,
memverifikasi hash-nya dari Horizon (status/memo/pengirim/penerima/jumlah/aset),
mengecek saldo penerima bertambah tepat, lalu menimpa file ini dengan hasil LULUS PENUH.

Secret key dompet tes hanya ada di memori proses dan **tidak disimpan** ke file mana pun.
`;
  writeFileSync(new URL("../TEST-RESULT.md", import.meta.url), partial);
  console.log("Wrote TEST-RESULT.md (partial, blocker documented). Exit 3.");
  process.exit(3);
}
console.log("Submitted tx:", submitted.hash, "ledger", submitted.ledger);
assert(submitted.successful === true, "payment transaction successful");

// 5. Verify proof from Horizon (what the Verifikasi tab does)
await sleep(1500);
const fetchedTx = await retry(() => server.transactions().transaction(submitted.hash).call(), 'fetch tx');
const ops = await retry(() => server.operations().forTransaction(submitted.hash).limit(50).call(), 'fetch ops');
const pay = ops.records.find((o) => o.type === "payment");
assert(fetchedTx.successful === true, "Horizon tx successful=true");
assert(fetchedTx.memo === invoice.id, `memo matches invoice ID (${fetchedTx.memo})`);
assert(!!pay, "payment operation present");
assert(pay.from === payer.publicKey(), "sender matches payer");
assert(pay.to === recipient.publicKey(), "recipient matches invoice address");
assert(Number(pay.amount) === Number(invoice.amount), `amount matches (${pay.amount} XLM)`);
assert(pay.asset_type === "native", "asset is native XLM");

// 6. Balances after
const payerAcc1 = await retry(() => server.loadAccount(payer.publicKey()), 'reload payer');
const recipAcc1 = await retry(() => server.loadAccount(recipient.publicKey()), 'reload recipient');
const delta = Number(native(recipAcc1)) - Number(native(recipAcc0));
console.log("Balances after : payer", native(payerAcc1), "XLM · recipient", native(recipAcc1), "XLM");
assert(Math.abs(delta - Number(invoice.amount)) < 1e-7, `recipient balance +${invoice.amount} XLM`);

const expert = `https://stellar.expert/explorer/testnet/tx/${submitted.hash}`;
const result = `# BuktiBayar — Hasil Tes End-to-End (Stellar Testnet Nyata)

- Waktu tes: ${startedAt}
- Jaringan: Stellar **testnet** · Horizon: ${HORIZON}
- SDK: \`@stellar/stellar-sdk\` (npm, Node ${process.version})
- Perintah: \`npm test\` (\`node test/e2e-testnet.mjs\`)
- Hasil: **LULUS semua assert** (alamat valid, Friendbot, round-trip invoice URL-hash,
  payment bermemo sukses, verifikasi Horizon: status/memo/pengirim/penerima/jumlah/aset,
  saldo penerima bertambah tepat ${invoice.amount} XLM)

## Bukti transaksi

| Field | Nilai |
|---|---|
| Invoice ID (memo) | \`${invoice.id}\` |
| Jumlah | ${invoice.amount} XLM (testnet) |
| Pengirim (publik) | \`${payer.publicKey()}\` |
| Penerima (publik) | \`${recipient.publicKey()}\` |
| Hash transaksi | \`${submitted.hash}\` |
| Ledger | ${submitted.ledger} |
| Waktu ledger (UTC) | ${fetchedTx.created_at} |
| Biaya jaringan | ${fetchedTx.fee_charged} stroop |
| Saldo penerima | ${native(recipAcc0)} → ${native(recipAcc1)} XLM |
| Saldo pengirim | ${native(payerAcc0)} → ${native(payerAcc1)} XLM |
| Explorer | ${expert} |

Secret key kedua dompet tes hanya ada di memori proses tes dan **tidak disimpan** ke file mana pun.
`;
writeFileSync(new URL("../TEST-RESULT.md", import.meta.url), result);
console.log("\nALL CHECKS PASSED");
console.log("Tx hash:", submitted.hash);
console.log("Explorer:", expert);
console.log("Wrote TEST-RESULT.md");
