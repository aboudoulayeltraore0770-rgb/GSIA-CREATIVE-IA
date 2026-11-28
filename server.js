require("dotenv").config();
const express = require("express");
const path = require("path");
const helmet = require("helmet");
const cors = require("cors");
const morgan = require("morgan");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const db = require("./db");
const { createPrediction, getPrediction, outputUrl } = require("./providers");
const storage = require("./storage");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET doit contenir au moins 32 caractères aléatoires.");
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_URL || true }));
app.use(express.json({ limit: "2mb" }));
app.use(morgan("tiny"));
app.use("/data", (_req, res) => res.sendStatus(404));
app.use(express.static(__dirname));

function addColumnIfMissing(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumnIfMissing("generations", "credits_refunded", "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing("generations", "storage_key", "TEXT");
addColumnIfMissing("generations", "input_image_url", "TEXT");

const sign = user => jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: "7d" });

function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing");
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Session invalide. Connectez-vous à nouveau." });
  }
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

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype);
    cb(ok ? null : new Error("Format accepté : JPG, PNG ou WEBP."), ok);
  }
});

app.get("/api/health", (_, res) => res.json({
  ok: true,
  app: "GSIA CREATIVE AI",
  aiMode: "replicate",
  storage: process.env.R2_BUCKET ? "cloud-configured" : "not-configured"
}));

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

/* Image de référence : le fichier est envoyé dans R2 puis Replicate reçoit son URL publique. */
app.post("/api/uploads/reference-image", auth, upload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Sélectionnez une image JPG, PNG ou WEBP." });
  try {
    const saved = await storage.saveBuffer(req.file.buffer, req.file.mimetype, "references");
    res.status(201).json({ imageUrl: saved.url, storageKey: saved.key });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "Téléversement impossible." });
  }
});

/* Création asynchrone : le débit de crédits est atomique et le suivi se fait via /api/generations/:id. */
app.post("/api/generate", auth, async (req, res) => {
  const { type, prompt, options = {} } = req.body || {};
  if (!["image", "video"].includes(type)) return res.status(400).json({ error: "Type de génération invalide." });
  if (typeof prompt !== "string" || prompt.trim().length < 5 || prompt.length > 3000)
    return res.status(400).json({ error: "Le prompt doit contenir entre 5 et 3000 caractères." });
  if (type === "video" && options.firstFrameUrl && !/^https:\/\//i.test(options.firstFrameUrl))
    return res.status(400).json({ error: "URL de l'image de référence invalide." });

  const cost = type === "image" ? 2 : 5;
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "Utilisateur introuvable." });
  if (user.credits < cost) return res.status(402).json({ error: "Crédits insuffisants. Passez à Premium ou rechargez votre compte." });

  try {
    const prediction = await createPrediction(type, prompt.trim(), options);
    const tx = db.transaction(() => {
      const current = db.prepare("SELECT credits FROM users WHERE id=?").get(user.id);
      if (!current || current.credits < cost) throw new Error("Crédits insuffisants.");
      db.prepare("UPDATE users SET credits=credits-? WHERE id=?").run(cost, user.id);
      return db.prepare(`INSERT INTO generations(user_id,type,prompt,status,result_url,provider_job_id,input_image_url)
        VALUES(?,?,?,?,?,?,?)`).run(user.id, type, prompt.trim(), prediction.status || "starting", null,
          prediction.id, options.firstFrameUrl || null);
    });
    const info = tx();
    const updated = db.prepare("SELECT * FROM users WHERE id=?").get(user.id);
    res.status(202).json({
      generation: { id: info.lastInsertRowid, type, prompt: prompt.trim(), status: prediction.status || "starting", resultUrl: null, demo: false },
      user: publicUser(updated)
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "La demande de génération a échoué." });
  }
});

/* Synchronisation partagée entre le navigateur et le worker Railway. */
const syncingGenerations = new Set();

async function syncGeneration(row) {
  if (!row || row.result_url || !row.provider_job_id || ["failed", "canceled"].includes(row.status)) return row;
  if (syncingGenerations.has(row.id)) return db.prepare("SELECT * FROM generations WHERE id=?").get(row.id);
  syncingGenerations.add(row.id);
  try {
    const prediction = await getPrediction(row.provider_job_id);
    const status = prediction.status || row.status;
    if (status === "succeeded") {
      const current = db.prepare("SELECT result_url FROM generations WHERE id=?").get(row.id);
      if (!current?.result_url) {
        const source = outputUrl(prediction.output);
        if (!source) throw new Error("Replicate a terminé sans retourner de fichier.");
        const saved = await storage.copyRemoteFile(source, row.type);
        db.prepare("UPDATE generations SET status='succeeded',result_url=?,storage_key=? WHERE id=? AND result_url IS NULL")
          .run(saved.url, saved.key, row.id);
      }
    } else if (["failed", "canceled"].includes(status)) {
      db.transaction(() => {
        const fresh = db.prepare("SELECT credits_refunded FROM generations WHERE id=?").get(row.id);
        if (fresh && !fresh.credits_refunded) {
          const refund = row.type === "image" ? 2 : 5;
          db.prepare("UPDATE users SET credits=credits+? WHERE id=?").run(refund, row.user_id);
          db.prepare("UPDATE generations SET status=?,credits_refunded=1 WHERE id=?").run(status, row.id);
        } else {
          db.prepare("UPDATE generations SET status=? WHERE id=?").run(status, row.id);
        }
      })();
    } else {
      db.prepare("UPDATE generations SET status=? WHERE id=?").run(status, row.id);
    }
  } finally {
    syncingGenerations.delete(row.id);
  }
  return db.prepare("SELECT * FROM generations WHERE id=?").get(row.id);
}

app.get("/api/generations/:id", auth, async (req, res) => {
  const row = db.prepare("SELECT * FROM generations WHERE id=? AND user_id=?").get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ error: "Génération introuvable." });
  try {
    const updatedGeneration = await syncGeneration(row);
    const updatedUser = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
    res.json({
      generation: {
        id: updatedGeneration.id,
        type: updatedGeneration.type,
        prompt: updatedGeneration.prompt,
        status: updatedGeneration.status,
        resultUrl: updatedGeneration.result_url
      },
      user: publicUser(updatedUser)
    });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message || "Impossible de récupérer le résultat." });
  }
});

/* Worker côté Railway : continue à archiver les résultats même si l'utilisateur ferme son navigateur. */
async function backgroundSync() {
  const pending = db.prepare(`SELECT * FROM generations
    WHERE result_url IS NULL AND provider_job_id IS NOT NULL
    AND status NOT IN ('failed','canceled','succeeded')
    ORDER BY id ASC LIMIT 10`).all();
  for (const row of pending) {
    try { await syncGeneration(row); }
    catch (e) { console.error(`Sync génération ${row.id}:`, e.message); }
  }
}
setTimeout(() => backgroundSync().catch(console.error), 5000);
setInterval(() => backgroundSync().catch(console.error), 15000);

app.get("/api/generations", auth, (req, res) => {
  const rows = db.prepare(`SELECT id,type,prompt,status,result_url AS resultUrl,created_at AS createdAt
    FROM generations WHERE user_id=? ORDER BY id DESC LIMIT 100`).all(req.user.id);
  res.json({ generations: rows });
});

/* Abonnement : demande en attente, pas de débit Mobile Money automatique. */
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

app.use((err, req, res, next) => {
  console.error(err);
  if (err instanceof multer.MulterError) return res.status(400).json({ error: "Image trop volumineuse (12 Mo maximum)." });
  res.status(err.status || 500).json({ error: err.message || "Erreur interne du serveur." });
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(PORT, () => console.log(`GSIA CREATIVE AI connecté à Replicate sur le port ${PORT}`));
