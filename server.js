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
// Données persistantes : sur Render, définir DATA_FILE=/data/data.json
// (le disque persistant est monté sur /data) pour survivre aux déploiements.
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");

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
  if (!Array.isArray(db.demandes)) db.demandes = [];
  if (!Array.isArray(db.speciaux)) {
    db.speciaux = db.special ? [{ painId: db.special.painId, capacite: Math.max(1, Number(db.special.capacite) || 10) }] : [];
  }
  if (!db.semaine) db.semaine = semaineEnCours();
  // Migration : reprendre les commandes de l'historique dont le jour de livraison n'est pas encore passe
  if (Array.isArray(db.historique) && db.historique.length) {
    const repris = [];
    db.historique = db.historique.filter((r) => {
      if (!r || r.dateLivraison) return true;
      const dateStr = livraisonDerivee(r);
      if (!dateStr || diffJours(dateStr) < 0) return true;
      r.dateLivraison = dateStr;
      repris.push(r);
      return false;
    });
    if (repris.length) db.reservations.push(...repris);
  }
  // Migration v2 : recharger le catalogue si l'ancienne version était en place
  if (!db.v2) {
    db.pains = PAINS_INITIAUX.map((p) => ({ ...p }));
    db.programme = { Mardi: [], Jeudi: [], Samedi: [] };
    db.speciaux = [];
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
function baseSpeciale(painId) {
  const p = db.pains.find((x) => x.id === painId);
  return p && p.parent ? p.parent : painId;
}

function moisCourant() {
  const p = parisParts();
  return p.annee + "-" + String(p.mois).padStart(2, "0");
}
function moisValide(m) { return /^\d{4}-\d{2}$/.test(m) && Number(m.slice(5, 7)) >= 1 && Number(m.slice(5, 7)) <= 12; }
function moisDuSp(sp) { return sp.mois || moisCourant(); }

function specialRestants(painId) {
  const sp = db.speciaux.find((x) => x.painId === painId);
  if (!sp) return 0;
  const res = db.reservations
    .filter((r) => r.special && r.statut === "confirmee" && baseSpeciale(r.painId) === painId)
    .reduce((s, r) => s + r.qte, 0);
  return Math.max(0, sp.capacite - res);
}

/* ---------- Semaine à dates fixes (heure de Paris) ----------
   La semaine en cours est définie par db.semaine : { Mardi: "AAAA-MM-JJ", ... }.
   Le lancement d'une nouvelle semaine (admin) fixe les dates sur le mardi suivant.
   Réservations ouvertes jusqu'à 2 jours avant la date, à 21h. ---------- */
function parisParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const v = {};
  for (const p of parts) v[p.type] = p.value;
  const noms = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    jourSem: noms[v.weekday] ?? 0,
    minutes: Number(v.hour) * 60 + Number(v.minute),
    annee: Number(v.year), mois: Number(v.month), jour: Number(v.day),
  };
}
function jourOffset(parts, offset) {
  const d = new Date(Date.UTC(parts.annee, parts.mois - 1, parts.jour + offset));
  return d.toISOString().slice(0, 10);
}
function semaineADate(baseOffset) {
  // baseOffset = mardi ; jeudi = +2 ; samedi = +4
  const p = parisParts();
  return { Mardi: jourOffset(p, baseOffset), Jeudi: jourOffset(p, baseOffset + 2), Samedi: jourOffset(p, baseOffset + 4) };
}
function semaineEnCours() {
  const p = parisParts();
  const diff = (p.jourSem - 2 + 7) % 7; // mardi le plus récent (aujourd'hui compris)
  return semaineADate(-diff);
}
function semaineSuivante() {
  const p = parisParts();
  let diff = (2 - p.jourSem + 7) % 7; // prochain mardi
  if (diff === 0) diff = 7; // si on est mardi, viser la semaine suivante
  return semaineADate(diff);
}
function diffJours(dateStr) {
  const p = parisParts();
  const auj = Date.UTC(p.annee, p.mois - 1, p.jour);
  const cible = Date.UTC(Number(dateStr.slice(0, 4)), Number(dateStr.slice(5, 7)) - 1, Number(dateStr.slice(8, 10)));
  return Math.round((cible - auj) / 86400000);
}
function livraisonDerivee(r) {
  // date de livraison reconstituee : prochaine occurrence du jour de livraison a partir de la date de commande
  // (coherente avec les delais : une commande creee lundi pour jeudi vise le jeudi suivant)
  if (!r.jour || !r.date) return null;
  const cibles = { Mardi: 2, Jeudi: 4, Samedi: 6 };
  const cible = cibles[r.special ? "Mardi" : r.jour];
  if (cible === undefined) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(r.date));
    const v = {};
    for (const p of parts) v[p.type] = p.value;
    const nomsJ = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const js = nomsJ[v.weekday] ?? 0;
    const delta = (cible - js + 7) % 7;
    return new Date(Date.UTC(Number(v.year), Number(v.month) - 1, Number(v.day) + delta)).toISOString().slice(0, 10);
  } catch (e) {
    return null;
  }
}
function livraisonHist(r) {
  const derivee = livraisonDerivee(r);
  if (r.dateLivraison) {
    // date stockee dans le passe mais incoherente avec la semaine de commande (semaine pointee trop ancienne) :
    // on fait confiance a la date reconstruite
    if (derivee && diffJours(r.dateLivraison) < 0 && derivee > r.dateLivraison) return derivee;
    return r.dateLivraison;
  }
  if (derivee && diffJours(derivee) < 0) return derivee;
  return (r.date || "").slice(0, 10) || (db.semaine && db.semaine[r.special ? "Mardi" : r.jour]);
}
function ouvertDate(dateStr) {
  const d = diffJours(dateStr);
  if (d > 2) return true;
  if (d === 2) return parisParts().minutes <= 21 * 60;
  return false;
}
function ouvertRes(r) {
  const d = r.dateLivraison || (db.semaine && db.semaine[r.special ? "Mardi" : r.jour]);
  return d ? ouvertDate(d) : false;
}
function ouvert(jour) {
  if (!db.semaine || !db.semaine[jour]) return false;
  return ouvertDate(db.semaine[jour]);
}

function painsPublics() {
  return db.pains.map((p) => {
    const par = p.parent ? db.pains.find((x) => x.id === p.parent) : null;
    const src = par && !par.parent ? par : p;
    return {
      id: p.id, nom: p.nom, poids: p.poids, prix: p.prix, parent: p.parent || null,
      photo: src.photo || null, description: src.description || "", ingredients: src.ingredients || "",
    };
  });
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
      programme, ouverts, dates: db.semaine,
      speciaux: db.speciaux
        .filter((sp) => moisDuSp(sp) === moisCourant())
        .map((sp) => ({ painId: sp.painId, restants: specialRestants(sp.painId), ouvert: ouvert("Mardi") })),
      mesReservations: db.reservations.filter((r) => r.membreId === m.id && r.statut === "confirmee")
        .map((r) => ({ ...r, dateLivraison: r.dateLivraison || (db.semaine && db.semaine[r.special ? "Mardi" : r.jour]), annulable: ouvertRes(r) })),
      monHistorique: db.historique
        .filter((r) => r.membreId === m.id)
        .map((r) => ({ ...r, dateLivraison: livraisonHist(r) }))
        .sort((a, b) => ((a.dateLivraison || a.date) < (b.dateLivraison || b.date) ? 1 : -1)),
      credit: Number(m.credit) || 0,
      mesDemandes: db.demandes.filter((d) => d.membreId === m.id),
    });
  }

  if (req.method === "POST" && url.pathname === "/api/demande") {
    const b = await lireBody(req);
    const membre = trouverMembre(b.code);
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    const texte = String(b.texte || "").trim().slice(0, 30);
    if (!texte) return envoyer(res, 400, { erreur: "Dites-nous ce qui vous ferait plaisir" });
    const d = { id: crypto.randomUUID(), membreId: membre.id, nom: membre.nom, texte, statut: "nouvelle", date: new Date().toISOString() };
    db.demandes.push(d);
    sauver();
    return envoyer(res, 200, { ok: true, demande: d });
  }

  if (req.method === "POST" && url.pathname === "/api/annuler") {
    const b = await lireBody(req);
    const membre = trouverMembre(b.code);
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    const r = db.reservations.find((x) => x.id === b.id && x.membreId === membre.id);
    if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
    if (r.statut !== "confirmee") return envoyer(res, 400, { erreur: "Réservation déjà traitée" });
    if (!ouvertRes(r)) return envoyer(res, 409, { erreur: "Délai dépassé pour ce jour" });
    // recrediter le membre du montant preleve si la commande annulee n'a pas encore ete reglee
    const m = db.membres.find((x) => x.id === r.membreId);
    if ((r.debite || r.payeParCredit) && !r.reglee && m) {
      const painRef = db.pains.find((x) => x.id === r.painId);
      const montant = Math.round(((painRef ? painRef.prix : 0) * r.qte) * 100) / 100;
      m.credit = Math.round(((Number(m.credit) || 0) + montant) * 100) / 100;
      r.debite = false;
      r.payeParCredit = false;
    }
    r.statut = "annulee";
    sauver();
    return envoyer(res, 200, { ok: true, credit: m ? m.credit : 0 });
  }

  if (req.method === "POST" && url.pathname === "/api/modifier") {
    const b = await lireBody(req);
    const membre = trouverMembre(b.code);
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    const r = db.reservations.find((x) => x.id === b.id && x.membreId === membre.id);
    if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
    if (r.statut !== "confirmee") return envoyer(res, 400, { erreur: "Réservation déjà traitée" });
    const jour = r.special ? "Mardi" : r.jour;
    if (!ouvertRes(r)) return envoyer(res, 409, { erreur: "Délai dépassé pour ce jour" });
    const qte = Math.max(1, Math.min(5, Number(b.qte) || 1));
    if (r.special) {
      const base = baseSpeciale(r.painId);
      const sp = db.speciaux.find((x) => x.painId === base);
      const cap = sp ? sp.capacite : 0;
      const autres = db.reservations
        .filter((x) => x.special && baseSpeciale(x.painId) === base && x.statut === "confirmee" && x.id !== r.id)
        .reduce((sum, x) => sum + x.qte, 0);
      if (qte > Math.max(0, cap - autres))
        return envoyer(res, 409, { erreur: "Spécial du mois complet" });
    } else {
      const autres = db.reservations
        .filter((x) => x.jour === r.jour && x.creneauIdx === r.creneauIdx && x.statut === "confirmee" && x.id !== r.id)
        .reduce((sum, x) => sum + x.qte, 0);
      const c = (db.programme[r.jour] || [])[r.creneauIdx];
      if (!c || qte > Math.max(0, c.capacite - autres))
        return envoyer(res, 409, { erreur: "Plus assez disponibles pour ce pain" });
    }
    r.qte = qte;
    sauver();
    return envoyer(res, 200, { ok: true });
  }

  if (req.method === "POST" && url.pathname === "/api/reserver") {
    const b = await lireBody(req);
    const membre = trouverMembre(b.code);
    if (!membre) return envoyer(res, 401, { erreur: "Code membre requis" });
    const prenom = membre.nom; // le prénom est associé au code du membre
    if (!Array.isArray(b.items) || b.items.length === 0)
      return envoyer(res, 400, { erreur: "Sélection requise" });
    const nouvelles = [];
    for (const item of b.items) {
      const qte = Math.max(1, Math.min(5, Number(item.qte) || 1));
      if (item.special) {
        const sp = db.speciaux.find((x) => x.painId === item.painId);
        if (!sp) return envoyer(res, 400, { erreur: "Spécial du mois inconnu" });
        if (!ouvert("Mardi")) return envoyer(res, 409, { erreur: "Réservations fermées pour les spéciaux du mois" });
        if (qte > specialRestants(item.painId)) return envoyer(res, 409, { erreur: "Spécial du mois complet" });
        let pid = sp.painId;
        if (item.variationId) {
          const ref = db.pains.find((x) => x.id === item.variationId);
          if (ref && ref.parent === sp.painId) pid = ref.id;
        }
        nouvelles.push({
          id: crypto.randomUUID(), nom: membre.nom, prenom, membreId: membre.id,
          jour: "Mardi", special: true, painId: pid,
          qte, statut: "confirmee", date: new Date().toISOString(),
          dateLivraison: livraisonDerivee({ jour: "Mardi", date: new Date().toISOString() }),
        });
      } else {
        if (!db.programme[item.jour] || !(db.programme[item.jour] || [])[item.creneauIdx])
          return envoyer(res, 400, { erreur: "Créneau inconnu" });
        const s = restants(item.jour, item.creneauIdx);
        if (!ouvert(item.jour)) return envoyer(res, 409, { erreur: `Réservations fermées pour ${item.jour}` });
        if (qte > s) return envoyer(res, 409, { erreur: `Plus assez de ${item.painNom || "ce pain"} pour ${item.jour}` });
        const creneau = db.programme[item.jour][item.creneauIdx];
        let pid = creneau.painId;
        if (item.painId) {
          const ref = db.pains.find((x) => x.id === item.painId);
          if (ref && (ref.id === creneau.painId || ref.parent === creneau.painId)) pid = ref.id;
        }
        nouvelles.push({
          id: crypto.randomUUID(), nom: membre.nom, prenom, membreId: membre.id,
          jour: item.jour, creneauIdx: item.creneauIdx, painId: pid,
          qte, statut: "confirmee", date: new Date().toISOString(),
          dateLivraison: livraisonDerivee({ jour: item.jour, date: new Date().toISOString() }),
        });
      }
    }
    db.reservations.push(...nouvelles);
    // reglement systematique : la commande est toujours debitee du compte (credit ou dette)
    const total = nouvelles.reduce((sum, x) => {
      const pr = db.pains.find((y) => y.id === x.painId);
      return Math.round((sum + (pr ? pr.prix : 0) * x.qte) * 100) / 100;
    }, 0);
    const creditAvant = Math.round((Number(membre.credit) || 0) * 100) / 100;
    membre.credit = Math.round((creditAvant - total) * 100) / 100;
    const creditUtilise = Math.max(0, Math.min(creditAvant, total));
    const solde = Math.max(0, Math.round((total - creditAvant) * 100) / 100);
    const regleeParCredit = total > 0 && creditAvant >= total;
    for (const x of nouvelles) { x.debite = true; }
    sauver();
    return envoyer(res, 200, { ok: true, reservations: nouvelles, total, creditUtilise, solde, nouveauCredit: membre.credit, regleeParCredit });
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
      // jours deja passes de la semaine en cours : visibles dans l'historique sans attendre la fin de semaine
      const passees = db.reservations.filter((r) => {
        const d = r.dateLivraison || (db.semaine && (r.special ? db.semaine.Mardi : db.semaine[r.jour]));
        return d && diffJours(d) < 0;
      });      return envoyer(res, 200, {
        pains: db.pains, jours: JOURS, programme, dates: db.semaine,
        ouverts: JOURS.reduce((o, j) => (o[j] = ouvert(j), o), {}),
        reservations: db.reservations.map((r) => ({ reglee: false, payeParCredit: false, ...r, dateLivraison: r.dateLivraison || (db.semaine && db.semaine[r.special ? "Mardi" : r.jour]) })),
        speciaux: db.speciaux
          .map((sp) => ({ ...sp, mois: moisDuSp(sp), restants: moisDuSp(sp) === moisCourant() ? specialRestants(sp.painId) : sp.capacite }))
          .sort((a, b) => (a.mois < b.mois ? -1 : a.mois > b.mois ? 1 : 0)),
        membres: db.membres,
        demandes: db.demandes,
        historique: [...db.historique, ...passees]
          .map((r) => ({ reglee: false, payeParCredit: false, ...r, dateLivraison: livraisonHist(r) }))
          .sort((a, b) => ((a.dateLivraison || a.date) < (b.dateLivraison || b.date) ? 1 : -1)),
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
      const poids = String(b.poids == null ? "" : b.poids).trim().slice(0, 40) || "—";
      const prix = Math.max(0, Number(b.prix) || 0);
      let parent;
      if (b.parent === undefined) parent = undefined; // non fourni : ne pas changer
      else if (b.parent === null || b.parent === "") parent = null;
      else {
        const pp = db.pains.find((x) => x.id === b.parent && !x.parent);
        if (!pp) return envoyer(res, 400, { erreur: "Référence parente inconnue" });
        parent = pp.id;
      }
      const description = String(b.description == null ? "" : b.description).trim().slice(0, 300);
      const ingredients = String(b.ingredients == null ? "" : b.ingredients).trim().slice(0, 500);
      if (b.id) {
        const p = db.pains.find((x) => x.id === b.id);
        if (!p) return envoyer(res, 404, { erreur: "Pain inconnu" });
        if (parent === p.id) return envoyer(res, 400, { erreur: "Une référence ne peut pas être sa propre variation" });
        p.nom = nom.slice(0, 80); p.poids = poids; p.prix = prix;
        if (parent !== undefined) p.parent = parent;
        if (!p.parent) { p.description = description; p.ingredients = ingredients; }
      } else {
        db.pains.push({ id: crypto.randomUUID().slice(0, 8), nom: nom.slice(0, 80), poids, prix, parent,
          description: parent ? "" : description, ingredients: parent ? "" : ingredients });
      }
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/pain-photo") {
      const b = await lireBody(req);
      let p = db.pains.find((x) => x.id === b.id);
      if (!p) return envoyer(res, 404, { erreur: "Pain inconnu" });
      if (p.parent) p = db.pains.find((x) => x.id === p.parent) || p; // la photo se met sur l'ID principal
      if (b.photo === null || b.photo === "") { p.photo = null; }
      else {
        const ph = String(b.photo);
        if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/.test(ph)) return envoyer(res, 400, { erreur: "Format d'image invalide" });
        if (ph.length > 700000) return envoyer(res, 400, { erreur: "Image trop lourde (compresser max ~300px de large)" });
        p.photo = ph;
      }
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/pain-suppr") {
      const b = await lireBody(req);
      db.pains = db.pains.filter((p) => p.id !== b.id && p.parent !== b.id);
      for (const j of JOURS) db.programme[j] = (db.programme[j] || []).filter((c) => c.painId !== b.id);
      db.speciaux = db.speciaux.filter((x) => x.painId !== b.id);
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/special") {
      const b = await lireBody(req);
      const mois = moisValide(b.mois) ? b.mois : moisCourant();
      if (!b.painId) {
        db.speciaux = db.speciaux.filter((x) => moisDuSp(x) !== mois);
        sauver();
        return envoyer(res, 200, { ok: true });
      }
      if (!db.pains.find((p) => p.id === b.painId)) return envoyer(res, 400, { erreur: "Pain inconnu" });
      const capacite = Math.max(1, Number(b.capacite) || 10);
      const sp = db.speciaux.find((x) => x.painId === b.painId && moisDuSp(x) === mois);
      if (sp) sp.capacite = capacite;
      else db.speciaux.push({ painId: b.painId, capacite, mois });
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/special-suppr") {
      const b = await lireBody(req);
      const mois = moisValide(b.mois) ? b.mois : moisCourant();
      db.speciaux = db.speciaux.filter((x) => !(x.painId === b.painId && moisDuSp(x) === mois));
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/reservation-statut") {
      const b = await lireBody(req);
      const r = db.reservations.find((x) => x.id === b.id) || db.historique.find((x) => x.id === b.id);
      if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
      // recrediter le membre du montant preleve si on annule une commande non reglee
      if (b.statut === "annulee" && r.statut !== "annulee" && (r.debite || r.payeParCredit) && !r.reglee) {
        const m = db.membres.find((x) => x.id === r.membreId);
        if (m) {
          const painRef = db.pains.find((x) => x.id === r.painId);
          const montant = Math.round(((painRef ? painRef.prix : 0) * r.qte) * 100) / 100;
          m.credit = Math.round(((Number(m.credit) || 0) + montant) * 100) / 100;
        }
        r.debite = false;
        r.payeParCredit = false;
      }
      r.statut = b.statut;
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/demande-statut") {
      const b = await lireBody(req);
      const d = db.demandes.find((x) => x.id === b.id);
      if (!d) return envoyer(res, 404, { erreur: "Demande inconnue" });
      d.statut = b.statut === "prise en compte" ? "prise en compte" : "nouvelle";
      sauver();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/demande-suppr") {
      const b = await lireBody(req);
      db.demandes = db.demandes.filter((x) => x.id !== b.id);
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/reservation-suppr") {
      const b = await lireBody(req);
      const dansRes = db.reservations.find((x) => x.id === b.id);
      const r = dansRes || db.historique.find((x) => x.id === b.id);
      if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
      if (r.statut !== "annulee") return envoyer(res, 400, { erreur: "Seules les réservations annulées peuvent être supprimées" });
      db.reservations = db.reservations.filter((x) => x.id !== b.id);
      db.historique = db.historique.filter((x) => x.id !== b.id);
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/reservation-reglee") {
      const b = await lireBody(req);
      let r = db.reservations.find((x) => x.id === b.id);
      if (!r) r = db.historique.find((x) => x.id === b.id);
      if (!r) return envoyer(res, 404, { erreur: "Réservation inconnue" });
      const painRef = db.pains.find((x) => x.id === r.painId);
      const montant = Math.round(((painRef ? painRef.prix : 0) * r.qte) * 100) / 100;
      const m = db.membres.find((x) => x.id === r.membreId);
      if (b.reglee && !r.reglee) {
        // marquee reglee : le montant preleve sur le compte est restitue (reglement au retrait)
        if (m && r.debite) {
          m.credit = Math.round(((Number(m.credit) || 0) + montant) * 100) / 100;
          r.debite = false;
        }
      } else if (!b.reglee && r.reglee) {
        // decocher : le montant est de nouveau porte sur le compte
        if (m && r.debite === false && r.statut !== "annulee") {
          m.credit = Math.round(((Number(m.credit) || 0) - montant) * 100) / 100;
          r.debite = true;
        }
      }
      r.reglee = !!b.reglee;
      sauver();
      return envoyer(res, 200, { ok: true, credit: m ? m.credit : 0, montant });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/reservation-ajouter") {
      const b = await lireBody(req);
      const m = db.membres.find((x) => x.id === b.membreId);
      if (!m) return envoyer(res, 400, { erreur: "Membre inconnu" });
      let jour = String(b.jour || "");
      const p = db.pains.find((x) => x.id === b.painId);
      if (!p) return envoyer(res, 400, { erreur: "Référence inconnue" });
      if (!JOURS.includes(jour)) return envoyer(res, 400, { erreur: "Jour inconnu" });
      const qte = Math.max(1, Math.min(99, Number(b.qte) || 1));
      const r = {
        id: crypto.randomUUID(), nom: m.nom, prenom: m.nom, membreId: m.id,
        jour, painId: p.id, qte,
        statut: "confirmee", date: new Date().toISOString(),
        dateLivraison: livraisonDerivee({ jour, date: new Date().toISOString() }) || (db.semaine && db.semaine[jour]), debite: true,
      };
      const montant = Math.round(((Number(p.prix) || 0) * qte) * 100) / 100;
      m.credit = Math.round(((Number(m.credit) || 0) - montant) * 100) / 100;
      db.reservations.push(r);
      sauver();
      return envoyer(res, 200, { ok: true, credit: m.credit, montant });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/membre-credit") {
      const b = await lireBody(req);
      const m = db.membres.find((x) => x.id === b.id);
      if (!m) return envoyer(res, 404, { erreur: "Membre inconnu" });
      m.credit = Math.round((Number(b.credit) || 0) * 100) / 100; // peut etre negatif (impayes)
      sauver();
      return envoyer(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/admin/nouvelle-semaine") {
      // les commandes des jours encore a venir restent affichees jusqu'a leur date passee
      const ancienne = db.semaine;
      const dateLivr = (r) => r.dateLivraison || (ancienne && (r.special ? ancienne.Mardi : ancienne[r.jour]));
      const gardees = db.reservations.filter((r) => { const d = dateLivr(r); return d && diffJours(d) >= 0; });
      for (const r of gardees) { if (!r.dateLivraison) r.dateLivraison = dateLivr(r); }
      db.historique.push(...db.reservations.filter((r) => !gardees.includes(r)));
      db.reservations = gardees;
      db.programme = { Mardi: [], Jeudi: [], Samedi: [] }; // semaine vierge
      db.semaine = semaineSuivante();
      sauver();
      return envoyer(res, 200, { ok: true, semaine: db.semaine });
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
