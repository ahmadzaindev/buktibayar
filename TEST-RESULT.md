# BuktiBayar — Hasil Tes End-to-End (Stellar Testnet Nyata)

- Waktu tes: 2026-12-15T12:21:14.016Z
- Jaringan: Stellar **testnet** · Horizon: https://horizon-testnet.stellar.org
- SDK: `@stellar/stellar-sdk` (npm, Node v24.22.1)
- Perintah: `npm test` (`node test/e2e-testnet.mjs`)
- Hasil: **LULUS semua assert** (alamat valid, Friendbot, round-trip invoice URL-hash,
  payment bermemo sukses, verifikasi Horizon: status/memo/pengirim/penerima/jumlah/aset,
  saldo penerima bertambah tepat 12.5 XLM)

## Bukti transaksi

| Field | Nilai |
|---|---|
| Invoice ID (memo) | `BB-E2E91` |
| Jumlah | 12.5 XLM (testnet) |
| Pengirim (publik) | `GBLTBJJAXMVTVM23YCYFN4E54RSYAKK7HZHDERKUVVWUNJHW7IM2G4TW` |
| Penerima (publik) | `GDA5ZICOMZ2PQ4QGMO5MEOIBCW6QTJ3JGFQNJYOWPS7UDS3H5KQOWROR` |
| Hash transaksi | `78ee7934cd35e41e18a1210c1163ce71086c82c54698cdb2eccaaff79b4c87d0` |
| Ledger | 6262732 |
| Waktu ledger (UTC) | 2026-12-15T12:21:53Z |
| Biaya jaringan | 100 stroop |
| Saldo penerima | 10000.0000000 → 10012.5000000 XLM |
| Saldo pengirim | 10000.0000000 → 9987.4999900 XLM |
| Explorer | https://stellar.expert/explorer/testnet/tx/78ee7934cd35e41e18a1210c1163ce71086c82c54698cdb2eccaaff79b4c87d0 |

Secret key kedua dompet tes hanya ada di memori proses tes dan **tidak disimpan** ke file mana pun.
