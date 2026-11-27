require("dotenv").config();
const express = require("express");
const path = require("path");
const helmet = require("helmet");
const cors = require("cors");
const morgan = require("morgan");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("./db");
const { generate } = require("./providers");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.warn("WARNING: Set JWT_SECRET to a random value of at least 32 characters.");
}
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_URL || true }));
app.use(express.json({ limit: "2mb" }));
app.use(morgan("tiny"));
app.use(express.static(__dirname));

const sign = user => jwt.sign({ id: user.id, role: user.role }, JWT_SECRET || "unsafe-development-secret", { expiresIn: "7d" });
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing");
    req.user = jwt.verify(token, JWT_SECRET || "unsafe-development-secret");
    next();
  } catch { res.status(401).json({ error: "Session invalide. Connectez-vous à nouveau." }); }
}
function admin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Accès administrateur requis." });
  next();
}
function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, plan: user.plan, credits: user.credits };
}

const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword) {
  const exists = db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail.toLowerCase());
  if (!exists) {
    const hash = bcrypt.hashSync(adminPassword, 12);
    db.prepare("INSERT INTO users(name,email,password_hash,role,plan,credits) VALUES(?,?,?,?,?,?)")
      .run("Administrateur GSIA", adminEmail.toLowerCase(), hash, "admin", "premium", 9999);
  }
}

app.get("/api/health", (_, res) => res.json({ ok: true, app: "GSIA CREATIVE AI", aiMode: process.env.AI_MODE || "demo" }));

app.post("/api/auth/register", async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 8)
    return res.status(400).json({ error: "Nom, e-mail valide et mot de passe de 8 caractères minimum requis." });
  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)")
      .run(name.trim().slice(0, 80), email.toLowerCase(), hash);
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  } catch (e) {
    res.status(409).json({ error: e.code === "SQLITE_CONSTRAINT_UNIQUE" ? "Cette adresse e-mail est déjà utilisée." : "Inscription impossible." });
  }
});
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE email=?").get(String(email || "").toLowerCase());
  if (!user || !(await bcrypt.compare(password || "", user.password_hash)))
    return res.status(401).json({ error: "Adresse e-mail ou mot de passe incorrect." });
  res.json({ token: sign(user), user: publicUser(user) });
});
app.get("/api/me", auth, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Utilisateur introuvable." });
  res.json({ user: publicUser(user) });
});

app.post("/api/generate", auth, async (req, res) => {
  const { type, prompt, options = {} } = req.body || {};
  if (!["image", "video"].includes(type)) return res.status(400).json({ error: "Type de génération invalide." });
  if (typeof prompt !== "string" || prompt.trim().length < 5 || prompt.length > 3000)
    return res.status(400).json({ error: "Le prompt doit contenir entre 5 et 3000 caractères." });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  const cost = type === "image" ? 2 : 5;
  if (user.credits < cost) return res.status(402).json({ error: "Crédits insuffisants. Passez à Premium ou rechargez votre compte." });
  try {
    const result = await generate(type, prompt.trim(), options);
    db.prepare("UPDATE users SET credits=credits-? WHERE id=?").run(cost, user.id);
    const info = db.prepare(`INSERT INTO generations(user_id,type,prompt,status,result_url,provider_job_id)
      VALUES(?,?,?,?,?,?)`).run(user.id, type, prompt.trim(), result.status, result.resultUrl, result.providerJobId);
    const updated = db.prepare("SELECT * FROM users WHERE id=?").get(user.id);
    res.status(201).json({
      generation: { id: info.lastInsertRowid, type, prompt, status: result.status, resultUrl: result.resultUrl, demo: !!result.demo },
      user: publicUser(updated)
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "La génération a échoué." });
  }
});
app.get("/api/generations", auth, (req, res) => {
  const rows = db.prepare("SELECT id,type,prompt,status,result_url AS resultUrl,created_at AS createdAt FROM generations WHERE user_id=? ORDER BY id DESC LIMIT 100").all(req.user.id);
  res.json({ generations: rows });
});

// Subscription request: records an order only. A real payment provider and signed webhook are required before granting Premium.
app.post("/api/subscribe", auth, (req, res) => {
  const { plan = "premium" } = req.body || {};
  if (plan !== "premium") return res.status(400).json({ error: "Offre inconnue." });
  const info = db.prepare("INSERT INTO payments(user_id,plan,amount,currency,status) VALUES(?,?,?,?,?)")
    .run(req.user.id, "premium", 1000, "XOF", "pending");
  res.status(202).json({ message: "Demande d'abonnement enregistrée. Le paiement doit être confirmé par l'administrateur.", paymentId: info.lastInsertRowid });
});

app.get("/api/admin/overview", auth, admin, (req, res) => {
  const users = db.prepare("SELECT id,name,email,role,plan,credits,created_at AS createdAt FROM users ORDER BY id DESC LIMIT 200").all();
  const generations = db.prepare("SELECT g.id,g.type,g.status,g.created_at AS createdAt,u.email FROM generations g JOIN users u ON u.id=g.user_id ORDER BY g.id DESC LIMIT 100").all();
  const payments = db.prepare("SELECT p.id,p.plan,p.amount,p.currency,p.status,p.created_at AS createdAt,u.email FROM payments p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 100").all();
  res.json({ users, generations, payments });
});
app.post("/api/admin/payments/:id/approve", auth, admin, (req, res) => {
  const payment = db.prepare("SELECT * FROM payments WHERE id=? AND status='pending'").get(req.params.id);
  if (!payment) return res.status(404).json({ error: "Paiement en attente introuvable." });
  const tx = db.transaction(() => {
    db.prepare("UPDATE payments SET status='approved' WHERE id=?").run(payment.id);
    db.prepare("UPDATE users SET plan='premium',credits=credits+200 WHERE id=?").run(payment.user_id);
  });
  tx();
  res.json({ ok: true, message: "Abonnement Premium activé après validation manuelle." });
});
app.use("/api", (err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Erreur interne du serveur." });
});
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(PORT, () => console.log(`GSIA CREATIVE AI running on http://localhost:${PORT}`));
