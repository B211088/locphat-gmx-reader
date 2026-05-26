const dotenv = require("dotenv");
dotenv.config();
const express = require("express");
const { ImapFlow } = require("imapflow");
const { simpleParser } = require("mailparser");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

// ===== GMX IMAP config =====
const IMAP_HOST = "imap.gmx.com";
const IMAP_PORT = 993;
const IMAP_SECURE = true;

// ===== Admin config =====
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const KEYS_FILE = process.env.KEYS_FILE || path.join(__dirname, "keys.json");

// ===== Keys storage =====
function loadKeys() {
  try {
    if (fs.existsSync(KEYS_FILE)) {
      return JSON.parse(fs.readFileSync(KEYS_FILE, "utf8"));
    }
  } catch (e) {
    console.error("Load keys error:", e.message);
  }
  return { keys: [] };
}

function saveKeys(data) {
  try {
    fs.writeFileSync(KEYS_FILE, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error("Save keys error:", e.message);
  }
}

let keysData = loadKeys();

function isValidKey(key) {
  if (!key) return false;
  const k = keysData.keys.find((x) => x.key === key && x.enabled);
  if (!k) return false;
  if (k.expiresAt && Date.now() > k.expiresAt) return false;
  k.lastUsed = Date.now();
  saveKeys(keysData);
  return true;
}

function generateKey() {
  const raw = crypto.randomBytes(8).toString("hex").toUpperCase();
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

app.use(express.json({ limit: "2mb" }));

// Chặn /admin.html trước khi static serve (giấu URL mặc định)
app.get("/admin.html", (req, res) => {
  res.status(404).send("Not found");
});

// Route admin tuỳ chỉnh: /locphat/admin
app.get("/locphat/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.use(express.static(path.join(__dirname, "public")));

// ===== Middlewares =====
function requireKey(req, res, next) {
  const key = req.headers["x-access-key"] || req.body?.accessKey;
  if (!isValidKey(key)) {
    return res.status(401).json({ error: "Key không hợp lệ hoặc đã hết hạn" });
  }
  next();
}

function requireAdmin(req, res, next) {
  const pass = req.headers["x-admin-password"] || req.body?.adminPassword;
  if (pass !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: "Sai admin password" });
  }
  next();
}

// ===== Public API =====
app.post("/api/verify-key", (req, res) => {
  const { key } = req.body;
  if (!isValidKey(key)) {
    return res.status(401).json({ error: "Key không hợp lệ hoặc đã hết hạn" });
  }
  const info = keysData.keys.find((x) => x.key === key);
  res.json({
    ok: true,
    label: info?.label || "",
    expiresAt: info?.expiresAt || null,
  });
});

// ===== Mail APIs (cần key) =====
app.post("/api/inbox", requireKey, async (req, res) => {
  const { user, pass, limit = 30 } = req.body;
  if (!user || !pass)
    return res.status(400).json({ error: "Missing credentials" });

  const client = new ImapFlow({
    host: IMAP_HOST,
    port: IMAP_PORT,
    secure: IMAP_SECURE,
    auth: { user, pass },
    logger: false,
    tls: { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    const messages = [];
    try {
      const total = client.mailbox.exists;
      if (total === 0) return res.json({ ok: true, total: 0, messages: [] });
      const start = Math.max(1, total - limit + 1);
      for await (const msg of client.fetch(`${start}:${total}`, {
        envelope: true,
        flags: true,
        uid: true,
        internalDate: true,
      })) {
        messages.push({
          uid: msg.uid,
          subject: msg.envelope?.subject || "(no subject)",
          from: msg.envelope?.from?.[0]
            ? `${msg.envelope.from[0].name || ""} <${msg.envelope.from[0].address}>`.trim()
            : "",
          date: msg.envelope?.date || msg.internalDate,
          seen: msg.flags?.has("\\Seen") || false,
        });
      }
      messages.reverse();
    } finally {
      lock.release();
    }
    await client.logout();
    res.json({ ok: true, total: messages.length, messages });
  } catch (err) {
    try {
      await client.logout();
    } catch (_) {}
    res.status(500).json({ error: err.message || "IMAP error" });
  }
});

app.post("/api/message", requireKey, async (req, res) => {
  const { user, pass, uid } = req.body;
  if (!user || !pass || !uid)
    return res.status(400).json({ error: "Missing parameters" });

  const client = new ImapFlow({
    host: IMAP_HOST,
    port: IMAP_PORT,
    secure: IMAP_SECURE,
    auth: { user, pass },
    logger: false,
    tls: { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX");
    let parsed = null;
    try {
      const { content } = await client.download(String(uid), undefined, {
        uid: true,
      });
      parsed = await simpleParser(content);
    } finally {
      lock.release();
    }
    await client.logout();

    res.json({
      ok: true,
      subject: parsed.subject || "(no subject)",
      from: parsed.from?.text || "",
      to: parsed.to?.text || "",
      date: parsed.date,
      html: parsed.html || null,
      text: parsed.text || "",
      attachments: (parsed.attachments || []).map((a) => ({
        filename: a.filename,
        size: a.size,
        contentType: a.contentType,
      })),
    });
  } catch (err) {
    try {
      await client.logout();
    } catch (_) {}
    res.status(500).json({ error: err.message || "IMAP error" });
  }
});

// ===== Admin APIs =====
app.post("/api/admin/login", (req, res) => {
  const { password } = req.body;
  if (password !== ADMIN_PASSWORD)
    return res.status(401).json({ error: "Sai password" });
  res.json({ ok: true });
});

app.post("/api/admin/keys", requireAdmin, (req, res) => {
  res.json({ ok: true, keys: keysData.keys });
});

app.post("/api/admin/keys/create", requireAdmin, (req, res) => {
  const { label, expiresInDays } = req.body;
  const newKey = {
    key: generateKey(),
    label: label || "",
    enabled: true,
    createdAt: Date.now(),
    expiresAt: expiresInDays
      ? Date.now() + Number(expiresInDays) * 86400000
      : null,
    lastUsed: null,
  };
  keysData.keys.unshift(newKey);
  saveKeys(keysData);
  res.json({ ok: true, key: newKey });
});

app.post("/api/admin/keys/toggle", requireAdmin, (req, res) => {
  const { key } = req.body;
  const k = keysData.keys.find((x) => x.key === key);
  if (!k) return res.status(404).json({ error: "Key not found" });
  k.enabled = !k.enabled;
  saveKeys(keysData);
  res.json({ ok: true, key: k });
});

app.post("/api/admin/keys/delete", requireAdmin, (req, res) => {
  const { key } = req.body;
  keysData.keys = keysData.keys.filter((x) => x.key !== key);
  saveKeys(keysData);
  res.json({ ok: true });
});

app.get("/health", (_, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`GMX IMAP reader running on http://localhost:${PORT}`);
  console.log(
    `Admin password: ${ADMIN_PASSWORD === "change-me-please" ? "DEFAULT (set ADMIN_PASSWORD env to change)" : "set via env"}`,
  );
  console.log(`Keys file: ${KEYS_FILE}`);
});
