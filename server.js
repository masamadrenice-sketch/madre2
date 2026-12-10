/* ============================================================================
   MADRE — Serveur de réservations
   ============================================================================
   Démarrage : node server.js
   Variables : PORT (optionnel), ADMIN_PASSWORD (obligatoire)
   ============================================================================ */

const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "madre";
const DATA_FILE = path.join(__dirname, "data.json");

const JOURS = ["Mardi", "Jeudi", "Samedi"];

/* ---------- Catalogue des pains (modifiable depuis l'admin) ---------- */
const PAINS_INITIAUX = [
  { id: "buns-safran", nom: "Buns au safran x4", poids: 100, prix: 12.0 },
  { id: "buns-cannelle", nom: "Buns cannelle x4", poids: 100, prix: 10.0 },
  { id: "buns-cardamome", nom: "Buns cardamome x4", poids: 100, prix: 10.0 },
  { id: "buns-orange", nom: "Buns orange x6", poids: 100, prix: 10.0 },
  { id: "burger-buns", nom: "Burger buns x6", poids: 100, prix: 10.0 },
  { id: "ciabatta-l", nom: "Ciabatta L", poids: 1000, prix: 7.9 },
  { id: "ciabatta-m", nom: "Ciabatta M", poids: 700, prix: 7.9 },
  { id: "ciabatta-xs", nom: "Ciabatta XS", poids: 300, prix: 2.6 },
  { id: "coco-rugbrod", nom: "Coco rugbrod", poids: 800, prix: 10.0 },
  { id: "focaccia-part", nom: "Focaccia part", poids: 150, prix: 5.5 },
  { id: "focaccia-planche", nom: "Focaccia planche", poids: 1200, prix: 29.6 },
  { id: "granola-cacahuetes", nom: "Granola cacahuetes", poids: 150, prix: 4.5 },
  { id: "granola-mou", nom: "Granola mou ouvrir", poids: 130, prix: 4.5 },
  { id: "kimchi", nom: "Kimchi 1000", poids: 1000, prix: 20.0 },
  { id: "pain-seigle", nom: "Pain au seigle", poids: 800, prix: 7.5 },
  { id: "pain-graines-l", nom: "Pain aux graines L", poids: 900, prix: 10.0 },
  { id: "pain-graines-m", nom: "Pain aux graines M", poids: 630, prix: 7.0 },
  { id: "pain-olives-l", nom: "Pain aux olives L", poids: 1000, prix: 12.0 },
  { id: "pain-olives-m", nom: "Pain aux olives M", poids: 700, prix: 8.0 },
  { id: "pain-de-mie-huile", nom: "Pain de mie huile d'olive", poids: 1000, prix: 16.0 },
  { id: "pain-de-mie-integral", nom: "Pain de mie integral", poids: 1000, prix: 14.0 },
  { id: "pain-integral", nom: "Pain integral", poids: 1000, prix: 10.3 },
  { id: "pain-proteine", nom: "Pain proteine", poids: 1000, prix: 18.0 },
  { id: "pain-sans-gluten", nom: "Pain sans gluten", poids: 600, prix: 8.4 },
  { id: "pain-sg-cereales", nom: "Pain sans gluten aux cereales", poids: 600, prix: 9.0 },
  { id: "pan-de-cafe", nom: "Pan de cafe / matcha", poids: 1000, prix: 18.0 },
  { id: "pan-de-cafe-xs", nom: "Pan de cafe XS x8", poids: 85, prix: 16.0 },
];

/* ---------- Persistance ---------- */
let db = null;

function charger() {
  try {
    db = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (e) {
    db = {};
  }
  if (!db.pains || !Array.isArray(db.pains) || !db.pains.length) db.pains = PAINS_INITIAUX.map((p) => ({ ...p }));
  if (!db.programme) db.programme = { Mardi: [], Jeudi: [], Samedi: [] };
  if (!db.reservations) db.reservations = [];
  if (!db.historique) db.historique = [];
  if (!db.membres) db.membres = [];
  if (db.special === undefined) db.special = null;
  // Migration v2 : recharger le catalogue si l'ancienne version était en place
  if (!db.v2) {
    db.pains = PAINS_INITIAUX.map((p) => ({ ...p }));
    db.programme = { Mardi: [], Jeudi: [], Samedi: [] };
    db.special = null;
    db.v2 = true;
  }
  // Nettoyer l'heure (plus utilisée)
  for (const j of JOURS) {
    if (db.programme[j]) db.programme[j] = db.programme[j].map((c) => ({ painId: c.painId, capacite: Math.max(1, Number(c.capacite) || 10) }));
  }
  sauver();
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

function trouverMembre(code) {
  const c = String(code || "").trim().toLowerCase();
  return db.membres.find((x) => String(x.code).toLowerCase() === c) || null;
}

function reserves(jour, creneauIdx) {
  return db.reservations
    .filter((r) => r.jour === jour && r.creneauIdx === creneauIdx && r.statut === "confirmee")
    .reduce((s, r) => s + r.qte, 0);
}
function restants(jour, creneauIdx) {
  const c = (db.programme[jour] || [])[creneauIdx];
  if (!c) return 0;
  return Math.max(0, c.capacite - reserves(jour, creneauIdx));
}
function specialRestants() {
  if (!db.special) return 0;
  const res = db.reservations
    .filter((r) => r.special && r.statut === "confirmee")
    .reduce((s, r) => s + r.qte, 0);
  return Math.max(0, db.special.capacite - res);
}

/* Réservations ouvertes jusqu'à 2 jours avant le jour concerné, à 21h (heure de Paris) */
const NUMS = { Dimanche: 0, Lundi: 1, Mardi: 2, Mercredi: 3, Jeudi: 4, Vendredi: 5, Samedi: 6 };
function maintenantParis() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris", weekday: "short",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const v = {};
  for (const p of parts) v[p.type] = p.value;
  const noms = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { jour: noms[v.weekday] ?? 0, minutes: Number(v.hour) * 60 + Number(v.minute) };
}
function ouvert(jour) {
  if (!NUMS.hasOwnProperty(jour)) return false;
  const maintenant = maintenantParis();
  const ecarts = (NUMS[jour] - maintenant.jour + 7) % 7; // jours jusqu'à la prochaine occurrence
  const ecartLimite = ecarts - 2; // la limite est 2 jours avant, à 21h
  if (ecartLimite < 0) return false;
  if (ecartLimite === 0) return maintenant.minutes <= 21 * 60;
  return true;
}

function painsPublics() {
  return db.pains.map((p) => ({ id: p.id, nom: p.nom, poids: p.poids, prix: p.prix }));
}

/* ---------- API ---------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/data.json") return envoyer(res, 403, "Interdit");

  /* --- Accès membre --- */
  if (req.method === "POST" && url.pathname === "/api/public") {
    const b = await lireBody(req);
    const m = trouverMembre(b.code);
    if (!m) return envoyer(res, 401, { erreur: "Code inconnu" });
    const programme = {};
    const ouverts = {};
    for (const j of JOURS) {
      ouverts[j] = ouvert(j);
      programme[j] = (db.programme[j] || []).map((c, i) => ({
        painId: c.painId, restants: restants(j, i),
      }));
    }
    return envoyer(res, 200, {
      nom: m.nom, membreId: m.id, pains: painsPublics(), jours: JOURS,
      programme, ouverts,
      special: db.special ? { painId: db.special.painId, restants: specialRestants(), ouvert: ouvert("Mardi") } : null,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/reserver") {
    const b = await lireBody(req);
    const membre = trouverMembre(b.code);
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    const prenom = String(b.prenom || "").trim().slice(0, 60);
    if (!prenom) return envoyer(res, 400, { erreur: "Votre prénom est requis" });
    if (!Array.isArray(b.items) || b.items.length === 0)
      return envoyer(res, 400, { erreur: "Sélection requise" });
    const nouvelles = [];
    for (const item of b.items) {
      const qte = Math.max(1, Math.min(5, Number(item.qte) || 1));
      if (item.special) {
        if (!db.special) return envoyer(res, 400, { erreur: "Pas de spécial du mois" });
        if (!ouvert("Mardi")) return envoyer(res, 409, { erreur: "Réservations fermées pour le spécial du mois" });
        if (qte > specialRestants()) return envoyer(res, 409, { erreur: "Spécial du mois complet" });
        nouvelles.push({
          id: crypto.randomUUID(), nom: membre.nom, prenom, membreId: membre.id,
          jour: "Mardi", special: true, painId: db.special.painId,
          qte, statut: "confirmee", date: new Date().toISOString(),
        });
      } else {
        const s = restants(item.jour, item.creneauIdx);
        if (!db.programme[item.jour] || !(db.programme[item.jour] || [])[item.creneauIdx])
          return envoyer(res, 400, { erreur: "Créneau inconnu" });
        if (!ouvert(item.jour)) return envoyer(res, 409, { erreur: `Réservations fermées pour ${item.jour}` });
        if (qte > s) return envoyer(res, 409, { erreur: `Plus assez de ${item.painNom || "ce pain"} pour ${item.jour}` });
        nouvelles.push({
          id: crypto.randomUUID(), nom: membre.nom, prenom, membreId: membre.id,
          jour: item.jour, creneauIdx: item.creneauIdx, painId: db.programme[item.jour][item.creneauIdx].painId,
          qte, statut: "confirmee", date: new Date().toISOString(),
        });
      }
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
      return res.end("Acces boulangerie");
    }

    if (req.method === "GET" && url.pathname === "/api/admin/etat") {
      const programme = {};
      for (const j of JOURS) {
        programme[j] = (db.programme[j] || []).map((c, i) => ({ ...c, reserves: reserves(j, i), restants: restants(j, i), ouvert: ouvert(j) }));
      }
      const limite14 = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
      return envoyer(res, 200, {
        pains: db.pains, jours: JOURS, programme, ouverts: JOURS.reduce((o, j) => (o[j] = ouvert(j), o), {}),
        reservations: db.reservations,
        special: db.special ? { ...db.special, restants: specialRestants() } : null,
        membres: db.membres,
        historique: db.historique.filter((r) => r.date >= limite14),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/creneau") {
      const b = await lireBody(req);
      if (!db.programme[b.jour]) return envoyer(res, 400, { erreur: "Jour inconnu" });
      if (!db.pains.find((p) => p.id === b.painId)) return envoyer(res, 400, { erreur: "Pain inconnu" });
      db.programme[b.jour].push({ painId: b.painId, capacite: Math.max(1, Number(b.capacite) || 10) });
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/creneau-maj") {
      const b = await lireBody(req);
      const c = (db.programme[b.jour] || [])[b.creneauIdx];
      if (!c) return envoyer(res, 404, { erreur: "Créneau inconnu" });
      if (b.capacite !== undefined) c.capacite = Math.max(1, Number(b.capacite) || 1);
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

    if (req.method === "POST" && url.pathname === "/api/admin/pain") {
      const b = await lireBody(req);
      const nom = String(b.nom || "").trim();
      if (!nom) return envoyer(res, 400, { erreur: "Nom requis" });
      const poids = Math.max(1, Number(b.poids) || 1);
      const prix = Math.max(0, Number(b.prix) || 0);
      if (b.id) {
        const p = db.pains.find((x) => x.id === b.id);
        if (!p) return envoyer(res, 404, { erreur: "Pain inconnu" });
        p.nom = nom.slice(0, 80); p.poids = poids; p.prix = prix;
      } else {
        db.pains.push({ id: crypto.randomUUID().slice(0, 8), nom: nom.slice(0, 80), poids, prix });
      }
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/pain-suppr") {
      const b = await lireBody(req);
      db.pains = db.pains.filter((p) => p.id !== b.id);
      for (const j of JOURS) db.programme[j] = (db.programme[j] || []).filter((c) => c.painId !== b.id);
      if (db.special && db.special.painId === b.id) db.special = null;
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/special") {
      const b = await lireBody(req);
      if (!b.painId) { db.special = null; sauver(); return envoyer(res, 200, { ok: true }); }
      if (!db.pains.find((p) => p.id === b.painId)) return envoyer(res, 400, { erreur: "Pain inconnu" });
      db.special = { painId: b.painId, capacite: Math.max(1, Number(b.capacite) || 10) };
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/reservation-statut") {
      const b = await lireBody(req);
      const r = db.reservations.find((x) => x.id === b.id);
      if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
      r.statut = b.statut;
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/nouvelle-semaine") {
      db.historique.push(...db.reservations);
      db.reservations = [];
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/membre") {
      const b = await lireBody(req);
      const nom = String(b.nom || "").trim();
      const code = String(b.code || "").trim();
      if (!nom || !/^[A-Za-z0-9]{6}$/.test(code))
        return envoyer(res, 400, { erreur: "Nom requis et code de 6 caracteres (chiffres ou lettres, sans accent)" });
      if (db.membres.some((m) => m.code.toLowerCase() === code.toLowerCase()))
        return envoyer(res, 400, { erreur: "Ce code existe deja" });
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

    return envoyer(res, 404, { erreur: "Route inconnue" });
  }

  /* --- Pages --- */
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8"), "text/html; charset=utf-8");
  }
  if (req.method === "GET" && url.pathname === "/admin") {
    return envoyer(res, 200, fs.readFileSync(path.join(__dirname, "public", "admin.html"), "utf8"), "text/html; charset=utf-8");
  }

  envoyer(res, 404, "Introuvable", "text/plain");
});

server.listen(PORT, () => console.log(`MADRE en ligne sur le port ${PORT}`));
