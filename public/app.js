const state = {
  accounts: [],
  activeAccount: null,
  messages: [],
  activeMail: null,
  trashed: [],
  accessKey: null,
};

const $ = (id) => document.getElementById(id);

// ===== Key screen flow =====
async function tryKey(key) {
  const r = await fetch("/api/verify-key", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
  });
  return r.ok;
}

async function submitKey() {
  const key = $("keyInput").value.trim().toUpperCase();
  if (!key) return;
  $("keyError").textContent = "";
  const ok = await tryKey(key);
  if (!ok) {
    $("keyError").textContent = "Key không hợp lệ hoặc đã hết hạn";
    return;
  }
  state.accessKey = key;
  try {
    localStorage.setItem("accessKey", key);
  } catch (_) {}
  $("keyScreen").style.display = "none";
  $("mainApp").style.display = "grid";
}

$("keySubmitBtn").addEventListener("click", submitKey);
$("keyInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") submitKey();
});

// Auto-fill key từ localStorage nếu có
(async () => {
  try {
    const saved = localStorage.getItem("accessKey");
    if (saved) {
      const ok = await tryKey(saved);
      if (ok) {
        state.accessKey = saved;
        $("keyScreen").style.display = "none";
        $("mainApp").style.display = "grid";
      } else {
        localStorage.removeItem("accessKey");
      }
    }
  } catch (_) {}
})();

// Helper: gọi API có key
function apiFetch(url, body) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Access-Key": state.accessKey || "",
    },
    body: JSON.stringify(body),
  });
}

// ===== Parse input =====
$("loadBtn").addEventListener("click", () => {
  const raw = $("accountInput").value.trim();
  if (!raw) return alert("Vui lòng nhập danh sách maillam|password");

  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const accounts = [];
  for (const line of lines) {
    const sep = line.indexOf("|");
    if (sep === -1) continue;
    const user = line.slice(0, sep).trim();
    const pass = line.slice(sep + 1).trim();
    if (user && pass) accounts.push({ user, pass });
  }

  if (accounts.length === 0)
    return alert("Không tìm thấy dòng hợp lệ. Format: maillam|password");

  state.accounts = accounts;
  state.activeAccount = null;
  state.messages = [];
  state.activeMail = null;
  state.trashed = [];
  renderAccounts();
  renderHistory();
  resetMailList();
  resetMailView();
});

// Xoá toàn bộ history
$("clearHistoryBtn").addEventListener("click", () => {
  if (state.trashed.length === 0) return;
  if (
    !confirm(`Xoá vĩnh viễn ${state.trashed.length} tài khoản trong history?`)
  )
    return;
  state.trashed = [];
  renderHistory();
});

function renderAccounts() {
  const list = $("accountList");
  $("accountCount").textContent = state.accounts.length;
  list.innerHTML = "";
  state.accounts.forEach((acc, idx) => {
    const li = document.createElement("li");
    li.className =
      "account-item" + (state.activeAccount === idx ? " active" : "");
    const initial = acc.user.charAt(0).toUpperCase();
    li.innerHTML = `
      <div class="account-avatar">${escapeHtml(initial)}</div>
      <div class="account-info">
        <div class="account-mail">${escapeHtml(acc.user)}</div>
        <div class="account-status" id="status-${idx}"></div>
      </div>
      <button class="account-delete" title="Xoá khỏi danh sách" data-idx="${idx}">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
      </button>
    `;
    // Click vào item để chọn account
    li.addEventListener("click", (e) => {
      if (e.target.closest(".account-delete")) return; // bỏ qua nếu click nút xoá
      selectAccount(idx);
    });
    // Click nút xoá
    li.querySelector(".account-delete").addEventListener("click", (e) => {
      e.stopPropagation();
      deleteAccount(idx);
    });
    list.appendChild(li);
  });
}

function deleteAccount(idx) {
  const acc = state.accounts[idx];
  if (!acc) return;

  // Thêm vào đầu trashed
  state.trashed.unshift({ ...acc });

  // Xoá khỏi accounts
  state.accounts.splice(idx, 1);

  // Điều chỉnh activeAccount
  if (state.activeAccount === idx) {
    state.activeAccount = null;
    state.messages = [];
    state.activeMail = null;
    resetMailList();
    resetMailView();
  } else if (state.activeAccount !== null && state.activeAccount > idx) {
    state.activeAccount -= 1;
  }

  renderAccounts();
  renderHistory();
}

function restoreAccount(historyIdx) {
  const acc = state.trashed[historyIdx];
  if (!acc) return;

  // Xoá khỏi trashed
  state.trashed.splice(historyIdx, 1);

  // Đưa lên đầu list accounts
  state.accounts.unshift({ ...acc });

  // Nếu đang có active account thì dịch index xuống 1
  if (state.activeAccount !== null) {
    state.activeAccount += 1;
  }

  renderAccounts();
  renderHistory();
}

function renderHistory() {
  const block = $("historyBlock");
  const list = $("historyList");
  $("historyCount").textContent = state.trashed.length;

  if (state.trashed.length === 0) {
    block.style.display = "none";
    return;
  }
  block.style.display = "flex";
  list.innerHTML = "";
  state.trashed.forEach((acc, idx) => {
    const li = document.createElement("li");
    li.className = "history-item";
    li.innerHTML = `
      <span class="history-mail" title="${escapeHtml(acc.user)}">${escapeHtml(acc.user)}</span>
      <button class="history-restore" title="Khôi phục và đưa lên đầu" data-idx="${idx}">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
      </button>
    `;
    li.querySelector(".history-restore").addEventListener("click", () =>
      restoreAccount(idx),
    );
    list.appendChild(li);
  });
}

async function selectAccount(idx) {
  state.activeAccount = idx;
  state.activeMail = null;
  renderAccounts();
  resetMailView();

  const acc = state.accounts[idx];
  $("mailListTitle").textContent = acc.user;
  $("mailList").innerHTML =
    '<li class="empty"><span class="loader"></span> Đang ByPasss locking....</li>';
  $("mailStatus").textContent = "";
  setStatus(idx, "connecting...", "");

  try {
    const r = await apiFetch("/api/inbox", {
      user: acc.user,
      pass: acc.pass,
      limit: 50,
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Failed");

    state.messages = data.messages;
    renderMailList();
    setStatus(idx, `${data.messages.length} mail`, "success");
    $("mailStatus").textContent = `${data.messages.length} mail`;
    $("refreshBtn").disabled = false;
  } catch (err) {
    $("mailList").innerHTML =
      `<li class="empty" style="color:var(--danger)">Lỗi: ${escapeHtml(err.message)}</li>`;
    setStatus(idx, "lỗi đăng nhập", "error");
    $("refreshBtn").disabled = true;
  }
}

function setStatus(idx, text, cls) {
  const el = $(`status-${idx}`);
  if (!el) return;
  el.textContent = text;
  el.className = "account-status" + (cls ? " " + cls : "");
}

function renderMailList() {
  const list = $("mailList");
  if (state.messages.length === 0) {
    list.innerHTML = '<li class="empty">Hộp thư trống</li>';
    return;
  }
  list.innerHTML = "";
  state.messages.forEach((m) => {
    const li = document.createElement("li");
    li.className =
      "mail-item" +
      (m.seen ? "" : " unseen") +
      (state.activeMail === m.uid ? " active" : "");
    li.innerHTML = `
      <div class="mail-from">
        <span class="mail-from-name">${escapeHtml(extractName(m.from))}</span>
        <span class="mail-date">${formatDate(m.date)}</span>
      </div>
      <div class="mail-subject">${escapeHtml(m.subject)}</div>
    `;
    li.addEventListener("click", () => openMail(m.uid));
    list.appendChild(li);
  });
}

async function openMail(uid) {
  state.activeMail = uid;
  renderMailList();
  const acc = state.accounts[state.activeAccount];
  $("mailSubject").textContent = "Đang tải...";
  $("mailMeta").classList.remove("show");
  $("mailBody").innerHTML =
    '<p class="empty"><span class="loader"></span> Đang tải nội dung...</p>';

  try {
    const r = await apiFetch("/api/message", {
      user: acc.user,
      pass: acc.pass,
      uid,
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Failed");

    $("mailSubject").textContent = data.subject;

    const meta = $("mailMeta");
    meta.classList.add("show");
    meta.innerHTML = `
      <div class="mail-meta-row"><span class="mail-meta-label">Từ:</span><span class="mail-meta-value">${escapeHtml(data.from)}</span></div>
      <div class="mail-meta-row"><span class="mail-meta-label">Đến:</span><span class="mail-meta-value">${escapeHtml(data.to)}</span></div>
      <div class="mail-meta-row"><span class="mail-meta-label">Ngày:</span><span class="mail-meta-value">${formatDateFull(data.date)}</span></div>
    `;

    const body = $("mailBody");
    body.innerHTML = "";

    if (data.html) {
      // Render HTML trong iframe sandbox để an toàn
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-same-origin");
      body.appendChild(iframe);
      const doc = iframe.contentDocument;
      doc.open();
      doc.write(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>body{font-family:-apple-system,sans-serif;color:#18181b;margin:0;padding:0;font-size:14px;line-height:1.6}img{max-width:100%;height:auto}a{color:#2563eb}</style></head><body>${data.html}</body></html>`,
      );
      doc.close();
      // Auto resize iframe theo content
      iframe.onload = () => {
        try {
          iframe.style.height = doc.body.scrollHeight + 40 + "px";
        } catch (e) {}
      };
    } else if (data.text) {
      const pre = document.createElement("pre");
      pre.textContent = data.text;
      body.appendChild(pre);
    } else {
      body.innerHTML = '<p class="empty">(Mail không có nội dung)</p>';
    }

    if (data.attachments && data.attachments.length) {
      const att = document.createElement("div");
      att.className = "attachments";
      att.innerHTML =
        `<div class="attachments-title">Đính kèm (${data.attachments.length})</div>` +
        data.attachments
          .map(
            (a) =>
              `<span class="attachment-item">${escapeHtml(a.filename || "file")} · ${formatSize(a.size)}</span>`,
          )
          .join("");
      body.appendChild(att);
    }
  } catch (err) {
    $("mailSubject").textContent = "Lỗi";
    $("mailBody").innerHTML =
      `<p class="empty" style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
  }
}

$("refreshBtn").addEventListener("click", () => {
  if (state.activeAccount !== null) selectAccount(state.activeAccount);
});

function resetMailList() {
  $("mailListTitle").textContent = "Inbox";
  $("mailList").innerHTML =
    '<li class="empty">Chọn 1 tài khoản ở bên trái để đọc mail</li>';
  $("mailStatus").textContent = "";
  $("refreshBtn").disabled = true;
}

function resetMailView() {
  $("mailSubject").textContent = "Nội dung";
  $("mailMeta").classList.remove("show");
  $("mailMeta").innerHTML = "";
  $("mailBody").innerHTML = '<p class="empty">Chọn 1 mail để xem nội dung</p>';
}

// ===== Utils =====
function escapeHtml(s) {
  if (s == null) return "";
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

function extractName(from) {
  if (!from) return "(không rõ)";
  const m = from.match(/^(.*?)\s*<.+>$/);
  if (m && m[1]) return m[1].replace(/^"|"$/g, "").trim() || from;
  return from;
}

function formatDate(d) {
  if (!d) return "";
  const dt = new Date(d);
  const now = new Date();
  const sameDay = dt.toDateString() === now.toDateString();
  if (sameDay)
    return dt.toLocaleTimeString("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  const sameYear = dt.getFullYear() === now.getFullYear();
  if (sameYear)
    return dt.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
  return dt.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

function formatDateFull(d) {
  if (!d) return "";
  return new Date(d).toLocaleString("vi-VN");
}

function formatSize(b) {
  if (!b) return "";
  if (b < 1024) return b + " B";
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
  return (b / 1024 / 1024).toFixed(1) + " MB";
}
