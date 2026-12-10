/* ============================================================================
   MADRE — Calendrier des cuissons & réservations de pains
   Serveur complet en un seul fichier (Node.js pur, aucune dépendance).
   Stockage : fichier JSON (data.json), créé automatiquement.
   Mot de passe boulanger : variable d'environnement ADMIN_PASSWORD
   ============================================================================ */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "madre2026";
const DATA_FILE = path.join(__dirname, "data.json");
const JOURS = ["Mardi", "Jeudi", "Samedi"];

/* ---------- Données initiales ---------- */
const PAINS = [
  { id: "p1", nom: "Pain de campagne", desc: "Farine T80, levain naturel" },
  { id: "p2", nom: "Baguette tradition", desc: "Croûte croustillante" },
  { id: "p3", nom: "Pain aux céréales", desc: "Sept graines" },
  { id: "p4", nom: "Fougasse", desc: "Huile d'olive et herbes" },
  { id: "p5", nom: "Pain au levain", desc: "Fermentation 24 h" },
  { id: "p6", nom: "Brioche", desc: "Beurre et œufs" },
];

function programmeInitial() {
  return {
    Mardi: [{ painId: "p2", heure: "07:00", capacite: 30 }],
    Jeudi: [{ painId: "p2", heure: "07:00", capacite: 30 }],
    Samedi: [{ painId: "p2", heure: "07:00", capacite: 40 }],
  };
}

let db;
function charger() {
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (e) {
    db = { programme: programmeInitial(), reservations: [], pains: PAINS, membres: [] };
    sauver();
  }
  if (!db.pains) db.pains = PAINS;
  if (!db.membres) db.membres = [];
}
function sauver() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
charger();

/* ---------- Helpers ---------- */
function envoyer(res, code, contenu, type) {
  res.writeHead(code, { "Content-Type": type || "application/json; charset=utf-8" });
  res.end(typeof contenu === "string" ? contenu : JSON.stringify(contenu));
}
function lireBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch (e) { resolve({}); }
    });
  });
}
function resumePublic(jour, creneauIdx) {
  const c = (db.programme[jour] || [])[creneauIdx];
  if (!c) return null;
  const reserves = db.reservations
    .filter((r) => r.jour === jour && r.creneauIdx === creneauIdx && r.statut === "confirmee")
    .reduce((s, r) => s + r.qte, 0);
  return { ...c, reserves, restants: Math.max(0, c.capacite - reserves) };
}

/* ---------- API ---------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  // Fichier de données jamais servi publiquement
  if (url.pathname === "/data.json") return envoyer(res, 403, "Interdit");

  /* --- Public --- */
  if (req.method === "POST" && url.pathname === "/api/public") {
    const b = await lireBody(req);
    const m = db.membres.find((x) => x.code.toLowerCase() === String(b.code || "").trim().toLowerCase());
    if (!m) return envoyer(res, 401, { erreur: "Code inconnu" });
    const programme = {};
    for (const j of JOURS) {
      programme[j] = (db.programme[j] || []).map((_, i) => {
        const s = resumePublic(j, i);
        return { painId: s.painId, heure: s.heure, restants: s.restants };
      });
    }
    return envoyer(res, 200, { nom: m.nom, membreId: m.id, pains: db.pains, jours: JOURS, programme });
  }

  if (req.method === "POST" && url.pathname === "/api/login") {
    const b = await lireBody(req);
    const m = db.membres.find((x) => x.code.toLowerCase() === String(b.code || "").trim().toLowerCase());
    if (!m) return envoyer(res, 401, { erreur: "Code inconnu" });
    return envoyer(res, 200, { ok: true, nom: m.nom, membreId: m.id });
  }

  if (req.method === "POST" && url.pathname === "/api/reserver") {
    const b = await lireBody(req);
    const membre = db.membres.find((x) => x.code.toLowerCase() === String(b.code || "").trim().toLowerCase());
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    if (!Array.isArray(b.items) || b.items.length === 0)
      return envoyer(res, 400, { erreur: "Sélection requise" });
    const nouvelles = [];
    for (const item of b.items) {
      const s = resumePublic(item.jour, item.creneauIdx);
      if (!s) return envoyer(res, 400, { erreur: "Créneau inconnu" });
      const qte = Math.max(1, Math.min(5, Number(item.qte) || 1));
      if (qte > s.restants)
        return envoyer(res, 409, { erreur: `Plus que ${s.restants} disponible(s) pour ce pain` });
      nouvelles.push({
        id: crypto.randomUUID(),
        nom: membre.nom, membreId: membre.id,
        contact: String(b.contact || "").slice(0, 120),
        jour: item.jour, creneauIdx: item.creneauIdx, painId: s.painId,
        qte, statut: "confirmee", date: new Date().toISOString(),
      });
    }
    db.reservations.push(...nouvelles);
    sauver();
    return envoyer(res, 200, { ok: true, reservations: nouvelles });
  }

  /* --- Boulanger (protégé) --- */
  if (url.pathname.startsWith("/api/admin")) {
    const auth = req.headers.authorization || "";
    const attendu = "Basic " + Buffer.from("madre:" + ADMIN_PASSWORD).toString("base64");
    if (auth !== attendu) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="MADRE"' });
      return res.end("Accès boulangerie");
    }
    if (req.method === "GET" && url.pathname === "/api/admin/etat") {
      const programme = {};
      for (const j of JOURS) programme[j] = (db.programme[j] || []).map((_, i) => resumePublic(j, i));
      return envoyer(res, 200, { pains: db.pains, jours: JOURS, programme, reservations: db.reservations, membres: db.membres });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/creneau") {
      const b = await lireBody(req);
      if (!db.programme[b.jour]) return envoyer(res, 400, { erreur: "Jour inconnu" });
      db.programme[b.jour].push({ painId: b.painId, heure: b.heure || "07:00", capacite: Math.max(1, Number(b.capacite) || 10) });
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/creneau-maj") {
      const b = await lireBody(req);
      const c = (db.programme[b.jour] || [])[b.creneauIdx];
      if (!c) return envoyer(res, 404, { erreur: "Créneau inconnu" });
      if (b.capacite !== undefined) c.capacite = Math.max(1, Number(b.capacite) || 1);
      if (b.heure) c.heure = b.heure;
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/creneau-suppr") {
      const b = await lireBody(req);
      db.programme[b.jour].splice(b.creneauIdx, 1);
      db.reservations = db.reservations.filter((r) => !(r.jour === b.jour && r.creneauIdx === b.creneauIdx));
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/membre") {
    const b = await lireBody(req);
    const nom = String(b.nom || "").trim();
    const code = String(b.code || "").trim();
    if (!nom || !/^[A-Za-z0-9]{6}$/.test(code))
      return envoyer(res, 400, { erreur: "Nom requis et code de 6 caractères (chiffres ou lettres, sans accent)" });
    if (db.membres.some((m) => m.code.toLowerCase() === code.toLowerCase()))
      return envoyer(res, 400, { erreur: "Ce code existe déjà" });
    db.membres.push({ id: crypto.randomUUID(), nom: nom.slice(0, 80), code });
    sauver();
    return envoyer(res, 200, { ok: true });
  }
  if (req.method === "POST" && url.pathname === "/api/admin/membre-suppr") {
    const b = await lireBody(req);
    db.membres = db.membres.filter((m) => m.id !== b.id);
    sauver();
    return envoyer(res, 200, { ok: true });
  }
  if (req.method === "POST" && url.pathname === "/api/admin/reservation-statut") {
      const b = await lireBody(req);
      const r = db.reservations.find((x) => x.id === b.id);
      if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
      r.statut = b.statut; // "retiree" | "annulee"
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/nouvelle-semaine") {
      db.programme = {};
      for (const j of JOURS) db.programme[j] = (db.programme[j] || []).map((c) => ({ ...c }));
      db.reservations = [];
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    return envoyer(res, 404, { erreur: "Route inconnue" });
  }

  /* --- Interface web --- */
  if (req.method === "GET" && url.pathname === "/admin") {
    return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "public", "admin.html"), "utf8"), "text/html; charset=utf-8");
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8"), "text/html; charset=utf-8");
  }

  envoyer(res, 404, "Introuvable", "text/plain");
});

server.listen(PORT, () => console.log(`MADRE en ligne sur le port ${PORT}`));

/* ============================================================================
   DÉPLOIEMENT
   1. Mettre ce fichier (server.js) et le dossier public/ (index.html) sur l'hébergeur.
   2. Définir la variable d'environnement ADMIN_PASSWORD (mot de passe boulanger).
   3. Démarrer : node server.js
   Hébergeurs compatibles sans configuration : Render, Railway, Fly.io, Clever Cloud.
   Faire pointer votre domaine vers l'URL fournie par l'hébergeur.
   ============================================================================ */
