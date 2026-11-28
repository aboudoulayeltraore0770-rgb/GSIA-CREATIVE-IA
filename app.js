const $ = s => document.querySelector(s);
let token = localStorage.getItem("gsia_token") || "";
let currentUser = null, type = "image", authMode = "login";

const api = async (url, options = {}) => {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) };
  const isForm = options.body instanceof FormData;
  if (!isForm && options.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Une erreur est survenue.");
  return data;
};

function toast(msg) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
  setTimeout(() => el.style.display = "none", 3200);
}
function setUser(user) {
  currentUser = user;
  $("#credits").textContent = user ? `${user.credits} crédits · ${user.plan === "premium" ? "Premium" : "Gratuit"}` : "Visiteur";
  $("#authBtn").textContent = user ? "Déconnexion" : "Connexion";
  document.querySelectorAll(".admin-only").forEach(x => x.classList.toggle("hidden", user?.role !== "admin"));
}
async function refreshMe() {
  if (!token) { setUser(null); return; }
  try { const d = await api("/api/me"); setUser(d.user); }
  catch { token = ""; localStorage.removeItem("gsia_token"); setUser(null); }
}
function showTab(name) {
  document.querySelectorAll(".panel").forEach(p => p.classList.toggle("hidden", p.id !== name));
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  if (name === "gallery") loadGallery();
  if (name === "admin") loadAdmin();
}
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));

document.querySelectorAll(".choice").forEach(b => b.addEventListener("click", () => {
  type = b.dataset.type;
  document.querySelectorAll(".choice").forEach(x => x.classList.toggle("selected", x === b));
  $("#imageOptions").classList.toggle("hidden", type !== "image");
  $("#videoOptions").classList.toggle("hidden", type !== "video");
  $("#cost").textContent = type === "image" ? "· 2 crédits" : "· 5 crédits";
}));

$("#prompt").addEventListener("input", () => $("#count").textContent = `${$("#prompt").value.length}/3000`);

async function uploadReferenceImage(file) {
  const form = new FormData();
  form.append("image", file);
  const result = await api("/api/uploads/reference-image", { method: "POST", body: form });
  return result.imageUrl;
}

async function pollGeneration(id) {
  const maxAttempts = 120;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise(resolve => setTimeout(resolve, 4000));
    const data = await api(`/api/generations/${id}`);
    if (data.user) setUser(data.user);
    renderResult(data.generation);
    if (["succeeded", "failed", "canceled"].includes(data.generation.status)) {
      if (data.generation.status !== "succeeded") {
        toast("La génération n'a pas abouti. Les crédits ont été remboursés si la tâche a échoué.");
      } else {
        toast("Votre création est prête et enregistrée dans votre galerie.");
      }
      return;
    }
  }
  toast("La génération prend plus de temps que prévu. Retrouvez son état dans Ma galerie.");
}

$("#generate").addEventListener("click", async () => {
  if (!currentUser) { openAuth("login"); toast("Connectez-vous pour créer."); return; }
  const prompt = $("#prompt").value.trim();
  if (prompt.length < 5) { toast("Décrivez votre création en au moins 5 caractères."); return; }

  const btn = $("#generate");
  btn.disabled = true;
  btn.textContent = "Préparation…";

  try {
    let options;
    if (type === "image") {
      options = { size: $("#imageSize").value, style: $("#imageStyle").value };
    } else {
      options = { duration: Number($("#duration").value), aspectRatio: $("#aspect").value };
      const file = $("#videoImage")?.files?.[0];
      if (file) {
        btn.textContent = "Téléversement de l'image…";
        options.firstFrameUrl = await uploadReferenceImage(file);
      }
    }

    btn.textContent = "Envoi à Replicate…";
    const data = await api("/api/generate", {
      method: "POST",
      body: JSON.stringify({ type, prompt, options })
    });
    setUser(data.user);
    renderResult(data.generation);
    toast("Demande envoyée à Replicate. La génération continue en arrière-plan.");
    await pollGeneration(data.generation.id);
    if ($("#videoImage")) $("#videoImage").value = "";
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `✦ Générer ma création <span id="cost">· ${type === "image" ? 2 : 5} crédits</span>`;
  }
});

function renderResult(g) {
  $("#preview").classList.add("hidden");
  const el = $("#result");
  el.classList.remove("hidden");
  const status = escapeHtml(g.status || "processing");
  if (g.resultUrl && g.type === "video") {
    el.innerHTML = `<video controls playsinline preload="metadata" src="${escapeHtml(g.resultUrl)}"></video>
      <div class="result-meta">VIDÉO · ${status} · Stockage cloud GSIA</div>
      <a class="btn outline" href="${escapeHtml(g.resultUrl)}" target="_blank" rel="noopener">Ouvrir / télécharger la vidéo</a>`;
  } else if (g.resultUrl) {
    el.innerHTML = `<img alt="Création générée" src="${escapeHtml(g.resultUrl)}">
      <div class="result-meta">IMAGE · ${status} · Stockage cloud GSIA</div>
      <a class="btn outline" href="${escapeHtml(g.resultUrl)}" target="_blank" rel="noopener">Ouvrir / télécharger l'image</a>`;
  } else if (["failed", "canceled"].includes(g.status)) {
    el.innerHTML = `<div class="empty-state">La génération a échoué (${status}). Les crédits ont été remboursés automatiquement.</div>`;
  } else {
    el.innerHTML = `<div class="empty-state">Votre création est en cours chez Replicate…<br>Statut : ${status}</div>`;
  }
}

async function loadGallery() {
  if (!currentUser) {
    $("#galleryGrid").innerHTML = '<div class="empty-state">Connectez-vous pour retrouver vos créations.</div>';
    return;
  }
  try {
    const data = await api("/api/generations");
    $("#galleryGrid").innerHTML = data.generations.length
      ? data.generations.map(g => {
          const media = g.resultUrl
            ? (g.type === "video"
                ? `<video controls playsinline preload="metadata" src="${escapeHtml(g.resultUrl)}"></video>`
                : `<img src="${escapeHtml(g.resultUrl)}" alt="">`)
            : `<div class="empty-state">Résultat : ${escapeHtml(g.status)}</div>`;
          return `<article class="gallery-item">${media}<p><b>${escapeHtml(g.type.toUpperCase())}</b> · ${new Date(g.createdAt).toLocaleString("fr-FR")}<br>${escapeHtml(g.prompt)}</p></article>`;
        }).join("")
      : '<div class="empty-state">Votre galerie est encore vide. Lancez votre première création !</div>';
  } catch (e) { toast(e.message); }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

$("#refreshGallery").addEventListener("click", loadGallery);
$("#freePlan").addEventListener("click", () => currentUser ? toast("Votre compte gratuit est actif.") : openAuth("register"));
$("#premiumPlan").addEventListener("click", async () => {
  if (!currentUser) { openAuth("register"); return; }
  try {
    const d = await api("/api/subscribe", { method: "POST", body: JSON.stringify({ plan: "premium" }) });
    toast(d.message);
  } catch (e) { toast(e.message); }
});
$("#authBtn").addEventListener("click", () => {
  if (currentUser) {
    token = "";
    localStorage.removeItem("gsia_token");
    setUser(null);
    toast("Vous êtes déconnecté.");
  } else openAuth("login");
});
function openAuth(mode) {
  authMode = mode;
  $("#authError").textContent = "";
  $("#modalTitle").textContent = mode === "login" ? "Connexion" : "Créer un compte";
  $("#authFields").innerHTML = `${mode === "register" ? '<input id="authName" class="auth-input" placeholder="Votre nom" autocomplete="name">' : ""}
    <input id="authEmail" class="auth-input" placeholder="Adresse e-mail" type="email" autocomplete="email">
    <input id="authPassword" class="auth-input" placeholder="Mot de passe (8 caractères minimum)" type="password" autocomplete="${mode === "login" ? "current-password" : "new-password"}">`;
  $("#submitAuth").textContent = mode === "login" ? "Se connecter" : "Créer mon compte";
  $("#switchAuth").innerHTML = mode === "login" ? 'Pas encore de compte ? <a href="#">Créer un compte</a>' : 'Déjà inscrit ? <a href="#">Se connecter</a>';
  $("#switchAuth a").onclick = e => { e.preventDefault(); openAuth(mode === "login" ? "register" : "login"); };
  $("#modal").classList.remove("hidden");
}
$("#closeModal").onclick = () => $("#modal").classList.add("hidden");
$("#submitAuth").onclick = async () => {
  try {
    const body = { email: $("#authEmail").value, password: $("#authPassword").value };
    if (authMode === "register") body.name = $("#authName").value;
    const d = await api(`/api/auth/${authMode === "login" ? "login" : "register"}`, {
      method: "POST", body: JSON.stringify(body)
    });
    token = d.token;
    localStorage.setItem("gsia_token", token);
    setUser(d.user);
    $("#modal").classList.add("hidden");
    toast("Bienvenue dans GSIA CREATIVE AI.");
  } catch (e) { $("#authError").textContent = e.message; }
};

async function loadAdmin() {
  if (currentUser?.role !== "admin") return;
  try {
    const d = await api("/api/admin/overview");
    $("#adminData").innerHTML = `<h3>Utilisateurs (${d.users.length})</h3>
      <table class="admin-table"><tr><th>Nom</th><th>E-mail</th><th>Offre</th><th>Crédits</th></tr>
      ${d.users.map(u => `<tr><td>${escapeHtml(u.name)}</td><td>${escapeHtml(u.email)}</td><td>${escapeHtml(u.plan)}</td><td>${u.credits}</td></tr>`).join("")}</table>
      <h3>Demandes de paiement</h3>
      <table class="admin-table"><tr><th>ID</th><th>Compte</th><th>Montant</th><th>Statut</th><th>Action</th></tr>
      ${d.payments.map(p => `<tr><td>${p.id}</td><td>${escapeHtml(p.email)}</td><td>${p.amount} ${escapeHtml(p.currency)}</td><td>${escapeHtml(p.status)}</td><td>${p.status === "pending" ? `<button class="btn outline" data-approve="${p.id}">Valider</button>` : "—"}</td></tr>`).join("")}</table>
      <h3>Générations récentes</h3><p>${d.generations.length} génération(s) enregistrée(s).</p>`;
    document.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/payments/${b.dataset.approve}/approve`, { method: "POST" });
        toast("Paiement validé et Premium activé.");
        loadAdmin();
      } catch (e) { toast(e.message); }
    });
  } catch (e) { $("#adminData").textContent = e.message; }
}
$("#refreshAdmin").addEventListener("click", loadAdmin);

refreshMe();
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
