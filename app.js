"use strict";
/* BuktiBayar — invoice + bukti pembayaran terverifikasi di Stellar TESTNET.
   Tanpa server: invoice di-encode di URL hash, dompet di localStorage browser,
   bukti diverifikasi langsung dari Horizon testnet. */
(function () {
  var HORIZON_URL = "https://horizon-testnet.stellar.org";
  var FRIENDBOT_URL = "https://friendbot.stellar.org";
  var EXPERT_TX = "https://stellar.expert/explorer/testnet/tx/";
  var EXPERT_ACCOUNT = "https://stellar.expert/explorer/testnet/account/";
  var WALLET_KEY = "buktibayar.wallet.secret.testnet";

  var $ = function (id) { return document.getElementById(id); };
  var sdk = window.StellarSdk || null;
  var server = null;
  if (sdk) {
    server = new sdk.Horizon.Server(HORIZON_URL);
    $("sdk-status").textContent = "Stellar SDK siap · Horizon testnet: horizon-testnet.stellar.org";
  } else {
    $("sdk-status").textContent = "Stellar SDK gagal dimuat. Muat ulang halaman.";
  }

  var currentInvoice = null;   // invoice yang sedang dibuka untuk dibayar
  var walletKeypair = null;    // Keypair testnet milik pengguna (browser ini saja)
  var secretVisible = false;

  /* ---------- util ---------- */
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function showError(id, msg) {
    var el = $(id);
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.textContent = msg;
    el.hidden = false;
  }
  function shortAddr(a) { return a && a.length > 14 ? a.slice(0, 8) + "…" + a.slice(-6) : a; }
  function fmtTime(iso) {
    try {
      return new Intl.DateTimeFormat("id-ID", {
        dateStyle: "full", timeStyle: "medium", timeZone: "Asia/Jakarta"
      }).format(new Date(iso)) + " WIB";
    } catch (e) { return iso; }
  }
  function isValidPublicKey(a) {
    return !!sdk && typeof a === "string" && sdk.StrKey.isValidEd25519PublicKey(a.trim());
  }
  function parseAmount(raw) {
    var s = String(raw || "").trim().replace(",", ".");
    if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
    var n = Number(s);
    if (!(n > 0)) return null;
    return s.replace(/\.?0+$/, "") || "0";
  }
  function copyText(text, okMsg) {
    function done() { toast(okMsg || "Tersalin."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { toast("Gagal menyalin — salin manual ya."); }
      document.body.removeChild(ta);
    }
  }
  document.querySelectorAll("[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () { copyText($(btn.getAttribute("data-copy")).value); });
  });

  /* invoice <-> URL hash (base64url dari JSON UTF-8) */
  function encodeInvoice(inv) {
    var bytes = new TextEncoder().encode(JSON.stringify(inv));
    var bin = "";
    bytes.forEach(function (b) { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decodeInvoice(code) {
    var b64 = code.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var inv = JSON.parse(new TextDecoder().decode(bytes));
    if (!inv || inv.v !== 1 || !inv.id || !inv.to || !inv.amount) throw new Error("format");
    return inv;
  }
  function invoiceLink(inv) {
    return location.origin + location.pathname + "#/invoice/" + encodeInvoice(inv);
  }
  function proofLink(hash) {
    return location.origin + location.pathname + "#/verify/" + hash;
  }
  function newInvoiceId() {
    var chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", out = "";
    var rnd = new Uint32Array(6);
    crypto.getRandomValues(rnd);
    rnd.forEach(function (n) { out += chars[n % chars.length]; });
    return "BB-" + out; // 9 byte, aman untuk memo teks Stellar (maks 28 byte)
  }
  function kvRows(rows) {
    return rows.map(function (r) {
      return "<div><dt>" + esc(r[0]) + "</dt><dd" + (r[2] ? ' class="' + r[2] + '"' : "") + ">" + r[1] + "</dd></div>";
    }).join("");
  }
  function invoiceRows(inv) {
    var rows = [
      ["ID invoice (memo)", esc(inv.id), "mono"],
      ["Penerima", esc(inv.name || "—")],
      ["Alamat penerima", esc(inv.to), "mono break"],
      ["Jumlah", '<span class="amount-big">' + esc(inv.amount) + " XLM</span> <small>(testnet)</small>"]
    ];
    if (inv.note) rows.push(["Catatan", esc(inv.note)]);
    if (inv.created) rows.push(["Dibuat", esc(fmtTime(inv.created))]);
    return kvRows(rows);
  }

  /* ---------- tab ---------- */
  function showTab(name) {
    document.querySelectorAll(".tab").forEach(function (t) {
      t.classList.toggle("is-active", t.getAttribute("data-tab") === name);
    });
    document.querySelectorAll(".panel").forEach(function (p) {
      p.classList.toggle("is-active", p.id === "panel-" + name);
    });
    window.scrollTo({ top: 0 });
  }
  document.querySelectorAll(".tab").forEach(function (t) {
    t.addEventListener("click", function () { showTab(t.getAttribute("data-tab")); });
  });

  /* ---------- 1. buat invoice ---------- */
  $("inv-to").addEventListener("input", function () {
    var v = this.value.trim();
    var hint = $("inv-to-hint");
    if (!v) { hint.textContent = "Alamat publik diawali huruf G, 56 karakter. Bukan secret key (S…)."; return; }
    if (v.charAt(0) === "S") { hint.textContent = "Itu terlihat seperti SECRET KEY. Jangan dibagikan — yang dibutuhkan alamat publik G…"; return; }
    hint.textContent = isValidPublicKey(v) ? "Alamat valid." : "Alamat belum valid (harus 56 karakter diawali G).";
  });

  $("form-invoice").addEventListener("submit", function (e) {
    e.preventDefault();
    showError("inv-error", "");
    var name = $("inv-name").value.trim();
    var to = $("inv-to").value.trim();
    var amount = parseAmount($("inv-amount").value);
    var note = $("inv-note").value.trim();
    if (!name) return showError("inv-error", "Nama penerima wajib diisi.");
    if (!isValidPublicKey(to)) return showError("inv-error", "Alamat penerima tidak valid. Harus alamat publik Stellar diawali G (56 karakter).");
    if (!amount) return showError("inv-error", "Jumlah tidak valid. Contoh yang benar: 25 atau 25.5 (maks 7 angka desimal).");

    var inv = { v: 1, id: newInvoiceId(), name: name, to: to, amount: amount, note: note, created: new Date().toISOString() };
    var link = invoiceLink(inv);
    $("invoice-summary").innerHTML = invoiceRows(inv);
    $("invoice-link").value = link;
    $("invoice-open").href = link;
    $("invoice-wa").href = "https://wa.me/?text=" + encodeURIComponent(
      "Halo, ini invoice " + inv.id + " sebesar " + inv.amount + " XLM (Stellar testnet) untuk " + inv.name +
      (inv.note ? " — " + inv.note : "") + ". Bayar di sini: " + link);
    $("invoice-result").hidden = false;
    $("invoice-result").scrollIntoView({ behavior: "smooth", block: "start" });
    toast("Invoice " + inv.id + " dibuat.");
  });

  /* ---------- 2. dompet + bayar ---------- */
  function setWallet(kp, save) {
    walletKeypair = kp;
    secretVisible = false;
    if (save) { try { localStorage.setItem(WALLET_KEY, kp.secret()); } catch (e) {} }
    $("wallet-empty").hidden = true;
    $("wallet-box").hidden = false;
    $("wallet-public").textContent = kp.publicKey();
    $("wallet-secret").textContent = "•••••••• (tersimpan di browser ini)";
    $("wallet-reveal").textContent = "Lihat Secret Key";
    refreshWalletBalance();
    updatePayButton();
  }
  function clearWallet() {
    walletKeypair = null;
    try { localStorage.removeItem(WALLET_KEY); } catch (e) {}
    $("wallet-box").hidden = true;
    $("wallet-empty").hidden = false;
    updatePayButton();
  }
  function nativeBalance(account) {
    var b = (account.balances || []).filter(function (x) { return x.asset_type === "native"; })[0];
    return b ? b.balance : "0";
  }
  function refreshWalletBalance() {
    if (!walletKeypair || !server) return Promise.resolve();
    $("wallet-balance").textContent = "Memuat…";
    return server.loadAccount(walletKeypair.publicKey()).then(function (acc) {
      $("wallet-balance").textContent = nativeBalance(acc) + " XLM (testnet)";
    }).catch(function (err) {
      $("wallet-balance").textContent = err && err.response && err.response.status === 404
        ? "0 XLM — akun belum aktif, isi via Friendbot dulu."
        : "Gagal memuat saldo. Coba lagi.";
    });
  }
  $("wallet-create").addEventListener("click", function () {
    if (!sdk) return toast("SDK belum siap.");
    setWallet(sdk.Keypair.random(), true);
    $("wallet-status").textContent = "Dompet testnet baru dibuat. Klik “Isi Saldo via Friendbot” untuk mengaktifkannya.";
    toast("Dompet testnet dibuat.");
  });
  $("wallet-import").addEventListener("click", function () {
    var secret = $("wallet-import-secret").value.trim();
    try {
      var kp = sdk.Keypair.fromSecret(secret);
      $("wallet-import-secret").value = "";
      setWallet(kp, true);
      $("wallet-status").textContent = "Dompet testnet berhasil diimpor.";
    } catch (e) {
      toast("Secret key tidak valid.");
    }
  });
  $("wallet-friendbot").addEventListener("click", function () {
    if (!walletKeypair) return;
    var btn = this;
    btn.disabled = true;
    $("wallet-status").textContent = "Meminta XLM testnet ke Friendbot…";
    fetch(FRIENDBOT_URL + "?addr=" + encodeURIComponent(walletKeypair.publicKey()))
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error((res.j && (res.j.detail || res.j.title)) || "Friendbot menolak permintaan.");
        $("wallet-status").textContent = "Friendbot berhasil mengisi saldo testnet.";
        return refreshWalletBalance();
      })
      .catch(function (err) {
        $("wallet-status").textContent = "Friendbot gagal: " + err.message + " (biasanya karena akun sudah pernah diisi — saldo tetap bisa dipakai).";
        return refreshWalletBalance();
      })
      .then(function () { btn.disabled = false; });
  });
  $("wallet-refresh").addEventListener("click", refreshWalletBalance);
  $("wallet-reveal").addEventListener("click", function () {
    if (!walletKeypair) return;
    secretVisible = !secretVisible;
    $("wallet-secret").textContent = secretVisible ? walletKeypair.secret() : "•••••••• (tersimpan di browser ini)";
    this.textContent = secretVisible ? "Sembunyikan Secret Key" : "Lihat Secret Key";
    if (secretVisible) toast("Ini secret key TESTNET. Jangan pakai untuk dana asli.");
  });
  $("wallet-forget").addEventListener("click", function () {
    if (confirm("Hapus dompet testnet dari browser ini? Saldo testnet di alamat itu tidak bisa diakses lagi tanpa secret key-nya.")) {
      clearWallet();
      toast("Dompet dihapus dari browser ini.");
    }
  });

  function setInvoiceForPayment(inv) {
    currentInvoice = inv;
    $("pay-invoice-detail").hidden = false;
    $("pay-summary").innerHTML = invoiceRows(inv);
    $("pay-result").hidden = true;
    showError("pay-error", "");
    updatePayButton();
  }
  function updatePayButton() {
    var btn = $("pay-button");
    var ready = !!(currentInvoice && walletKeypair && sdk);
    btn.disabled = !ready;
    btn.textContent = currentInvoice
      ? "Bayar " + currentInvoice.amount + " XLM (testnet)"
      : "Bayar Sekarang";
    $("pay-hint").textContent = !currentInvoice
      ? "Buka invoice dulu (dari tautan, atau tempel tautannya di atas)."
      : !walletKeypair
        ? "Siapkan dompet testnet di atas, isi saldo via Friendbot, lalu bayar."
        : "Memo transaksi otomatis diisi ID invoice " + currentInvoice.id + " sebagai bukti pembayaran.";
  }
  $("pay-load-link").addEventListener("click", function () {
    showError("pay-link-error", "");
    var raw = $("pay-paste-link").value.trim();
    var m = raw.match(/#\/invoice\/([A-Za-z0-9_-]+)/);
    if (!m) return showError("pay-link-error", "Tautan tidak dikenali. Harus mengandung #/invoice/…");
    try {
      setInvoiceForPayment(decodeInvoice(m[1]));
      location.hash = "/invoice/" + m[1];
      toast("Invoice dimuat.");
    } catch (e) {
      showError("pay-link-error", "Isi tautan invoice rusak / tidak bisa dibaca.");
    }
  });

  $("pay-button").addEventListener("click", function () {
    if (!currentInvoice || !walletKeypair || !server) return;
    var btn = this;
    showError("pay-error", "");
    btn.disabled = true;
    btn.textContent = "Mengirim transaksi…";
    var inv = currentInvoice;
    server.loadAccount(walletKeypair.publicKey())
      .then(function (source) {
        var tx = new sdk.TransactionBuilder(source, {
          fee: sdk.BASE_FEE,
          networkPassphrase: sdk.Networks.TESTNET
        })
          .addOperation(sdk.Operation.payment({
            destination: inv.to,
            asset: sdk.Asset.native(),
            amount: inv.amount
          }))
          .addMemo(sdk.Memo.text(inv.id))
          .setTimeout(120)
          .build();
        tx.sign(walletKeypair);
        return server.submitTransaction(tx);
      })
      .then(function (res) {
        $("pay-result-summary").innerHTML = kvRows([
          ["Status", '<span class="pill pill-ok">BERHASIL</span>'],
          ["Invoice", esc(inv.id) + " — " + esc(inv.amount) + " XLM ke " + esc(inv.name || shortAddr(inv.to))],
          ["Hash transaksi", esc(res.hash), "mono break"],
          ["Ledger", esc(res.ledger)]
        ]);
        $("pay-proof-link").value = proofLink(res.hash);
        $("pay-expert").href = EXPERT_TX + res.hash;
        $("pay-result").hidden = false;
        $("pay-result").scrollIntoView({ behavior: "smooth", block: "start" });
        toast("Pembayaran berhasil terkirim.");
        refreshWalletBalance();
      })
      .catch(function (err) {
        var detail = "";
        try {
          var codes = err.response.data.extras.result_codes;
          detail = " Kode hasil: " + JSON.stringify(codes) + ".";
        } catch (e) {}
        var msg = err && err.response && err.response.status === 404
          ? "Dompet belum aktif di testnet. Klik “Isi Saldo via Friendbot” dulu."
          : "Pembayaran gagal: " + (err.message || err) + detail;
        showError("pay-error", msg);
      })
      .then(function () { updatePayButton(); });
  });
  $("pay-verify-now").addEventListener("click", function () {
    var link = $("pay-proof-link").value;
    var hash = link.split("/verify/")[1];
    if (hash) { $("verify-hash").value = hash; showTab("verifikasi"); verifyHash(hash); }
  });

  /* ---------- 3. verifikasi ---------- */
  function verifyHash(hash) {
    showError("verify-error", "");
    $("verify-result").hidden = true;
    if (!/^[0-9a-fA-F]{64}$/.test(hash)) {
      showError("verify-error", "Hash tidak valid. Harus 64 karakter heksadesimal (0-9, a-f).");
      return Promise.resolve();
    }
    if (!server) { showError("verify-error", "SDK belum siap."); return Promise.resolve(); }
    var btn = $("verify-button");
    btn.disabled = true;
    btn.textContent = "Mengambil data dari Horizon…";
    return Promise.all([
      server.transactions().transaction(hash).call(),
      server.operations().forTransaction(hash).limit(50).call()
    ]).then(function (both) {
      var tx = both[0], ops = both[1].records || [];
      var payments = ops.filter(function (o) { return o.type === "payment" || o.type === "create_account"; });
      var rows = [
        ["Status", tx.successful ? '<span class="pill pill-ok">SUKSES di blockchain</span>' : '<span class="pill pill-bad">GAGAL</span>'],
        ["Hash transaksi", esc(tx.hash), "mono break"],
        ["Waktu (WIB)", esc(fmtTime(tx.created_at))],
        ["Ledger", esc(tx.ledger)],
        ["Memo", tx.memo ? esc(tx.memo) + ' <small>(ID invoice)</small>' : "— (tanpa memo)", "mono"]
      ];
      if (payments.length === 0) {
        rows.push(["Pembayaran", "Transaksi ini tidak berisi operasi pembayaran XLM."]);
      }
      payments.forEach(function (op, i) {
        var amount = op.type === "create_account" ? op.starting_balance : op.amount;
        var asset = op.type === "create_account" || op.asset_type === "native"
          ? "XLM" : (op.asset_code + ":" + shortAddr(op.asset_issuer));
        var to = op.type === "create_account" ? op.account : op.to;
        var from = op.from || op.funder || tx.source_account;
        var prefix = payments.length > 1 ? "Pembayaran " + (i + 1) + " — " : "";
        rows.push([prefix + "Jumlah", '<span class="amount-big">' + esc(amount) + " " + esc(asset) + "</span> <small>(testnet)</small>"]);
        rows.push([prefix + "Pengirim", esc(from), "mono break"]);
        rows.push([prefix + "Penerima", esc(to), "mono break"]);
      });
      rows.push(["Biaya jaringan", esc(tx.fee_charged) + " stroop"]);
      $("verify-title").textContent = tx.successful ? "Bukti pembayaran valid" : "Transaksi ditemukan, status gagal";
      $("verify-summary").innerHTML = kvRows(rows);
      $("verify-expert").href = EXPERT_TX + tx.hash;
      $("verify-result").hidden = false;
      $("verify-result").scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (err) {
      showError("verify-error", err && err.response && err.response.status === 404
        ? "Hash tidak ditemukan di Stellar testnet. Pastikan hash-nya dari testnet, bukan mainnet."
        : "Gagal mengambil data dari Horizon: " + (err.message || err));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = "Verifikasi di Horizon";
    });
  }
  $("form-verify").addEventListener("submit", function (e) {
    e.preventDefault();
    var hash = $("verify-hash").value.trim();
    location.hash = "/verify/" + hash;
    verifyHash(hash);
  });
  $("verify-copy-link").addEventListener("click", function () {
    copyText(proofLink($("verify-hash").value.trim()), "Tautan bukti tersalin.");
  });

  /* ---------- 4. saldo ---------- */
  $("form-balance").addEventListener("submit", function (e) {
    e.preventDefault();
    showError("balance-error", "");
    $("balance-result").hidden = true;
    var addr = $("balance-address").value.trim();
    if (!isValidPublicKey(addr)) {
      return showError("balance-error", "Alamat tidak valid. Harus alamat publik Stellar diawali G (56 karakter).");
    }
    var btn = $("balance-button");
    btn.disabled = true;
    btn.textContent = "Mengambil saldo dari Horizon…";
    server.loadAccount(addr).then(function (acc) {
      var rows = [["Alamat", esc(addr), "mono break"]];
      (acc.balances || []).forEach(function (b) {
        var label = b.asset_type === "native" ? "XLM (testnet)" : b.asset_code + " (" + shortAddr(b.asset_issuer) + ")";
        rows.push([label, '<span class="amount-big">' + esc(b.balance) + "</span>"]);
      });
      rows.push(["Sequence", esc(acc.sequence), "mono"]);
      $("balance-summary").innerHTML = kvRows(rows);
      $("balance-expert").href = EXPERT_ACCOUNT + addr;
      $("balance-result").hidden = false;
    }).catch(function (err) {
      showError("balance-error", err && err.response && err.response.status === 404
        ? "Alamat belum aktif di testnet (belum pernah menerima XLM testnet). Isi dulu via Friendbot."
        : "Gagal mengambil saldo: " + (err.message || err));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = "Cek Saldo";
    });
  });

  /* ---------- routing dari URL hash ---------- */
  function route() {
    var h = location.hash || "";
    var inv = h.match(/^#\/invoice\/([A-Za-z0-9_-]+)/);
    var ver = h.match(/^#\/verify\/([0-9a-fA-F]{64})/);
    if (inv) {
      try {
        setInvoiceForPayment(decodeInvoice(inv[1]));
        showTab("bayar");
      } catch (e) {
        showTab("bayar");
        showError("pay-link-error", "Tautan invoice ini rusak / tidak bisa dibaca.");
      }
    } else if (ver) {
      $("verify-hash").value = ver[1];
      showTab("verifikasi");
      verifyHash(ver[1]);
    }
  }
  window.addEventListener("hashchange", route);

  /* ---------- init ---------- */
  if (sdk) {
    try {
      var saved = localStorage.getItem(WALLET_KEY);
      if (saved) setWallet(sdk.Keypair.fromSecret(saved), false);
    } catch (e) { /* dompet tersimpan rusak: abaikan */ }
  }
  updatePayButton();
  route();
})();
