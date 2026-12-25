/**
 * HMDB – API de synchronisation (Google Apps Script)
 * À coller dans le Google Sheet « HMDB – base films famille » :
 * Extensions > Apps Script, puis Déployer > Nouveau déploiement > Application Web
 * (Exécuter en tant que : moi ; Qui a accès : Tout le monde).
 *
 * Onglets attendus :
 *  - Statuts      : Clé | Titre | Statut | Par | Date
 *  - Demandes     : ID | Titre | Titre original | Année | TMDB | Affiche | Demandé par | Date | Statut | Note
 *  - Utilisateurs : Code | Nom | Rôle (admin ou famille)
 *  - Vidéothèque  : rempli automatiquement par le script de scan du PC (ne pas modifier à la main)
 *  - Corrections  : Titre détecté | Titre corrigé | Année | Catégorie | Saga | Ignorer (oui)
 * Le fichier Parse.gs (même projet) contient la reconnaissance des titres.
 */

var REQ_STATUSES = ['demande', 'encours', 'dispo', 'refuse'];
var FILM_STATUSES = ['vu', 'avoir', 'non', 'encours'];

function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function user_(code) {
  if (!code) return null;
  var rows = sheet_('Utilisateurs').getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === String(code).trim()) {
      return { nom: String(rows[i][1]), role: String(rows[i][2] || 'famille').trim() };
    }
  }
  return null;
}

function load_() {
  var statuts = {};
  var s = sheet_('Statuts').getDataRange().getValues();
  for (var i = 1; i < s.length; i++) {
    if (s[i][0]) statuts[String(s[i][0])] = { s: String(s[i][2]), par: String(s[i][3]), date: String(s[i][4]) };
  }
  var demandes = [];
  var d = sheet_('Demandes').getDataRange().getValues();
  for (var j = 1; j < d.length; j++) {
    if (!d[j][0]) continue;
    demandes.push({
      id: String(d[j][0]), titre: String(d[j][1]), orig: String(d[j][2]), annee: String(d[j][3]),
      tmdb: String(d[j][4]), affiche: String(d[j][5]), par: String(d[j][6]),
      date: String(d[j][7]), statut: String(d[j][8]), note: String(d[j][9])
    });
  }
  var fiches = {};
  var fs = SpreadsheetApp.getActive().getSheetByName('Fiches');
  if (fs) fs.getDataRange().getValues().slice(1).forEach(function (r) { if (r[0] && r[1]) fiches[String(r[0])] = String(r[1]); });
  return { statuts: statuts, demandes: demandes, fiches: fiches };
}

function today_() {
  return Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
}

function sheetOrCreate_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  return sh;
}

/** Demandes en attente dont le film vient d'arriver au scan : passées à « Disponible ». */
function fulfilRequests_(lib) {
  var sh = sheet_('Demandes'), rows = sh.getDataRange().getValues(), idx = {}, n = 0;
  lib.forEach(function (r) { var k = hmdbNorm(r[0]); (idx[k] = idx[k] || []).push(+r[1] || 0); });
  for (var i = 1; i < rows.length; i++) {
    var stt = String(rows[i][8]);
    if (stt !== 'demande' && stt !== 'encours') continue;
    var y = +rows[i][3] || 0, hit = false;
    [rows[i][1], rows[i][2]].forEach(function (t) {
      (idx[hmdbNorm(t || '')] || []).forEach(function (ly) { if (!y || !ly || Math.abs(ly - y) <= 1) hit = true; });
    });
    if (hit && hmdbNorm(rows[i][1] || '')) { sh.getRange(i + 1, 9).setValue('dispo'); n++; }
  }
  return n;
}

function corrections_() {
  var sh = sheetOrCreate_('Corrections', ['Titre détecté', 'Titre corrigé', 'Année', 'Catégorie', 'Saga', 'Ignorer (oui)']);
  var rows = sh.getDataRange().getValues(), c = {};
  for (var i = 1; i < rows.length; i++) {
    if (!rows[i][0]) continue;
    var ign = String(rows[i][5]).trim().toLowerCase() === 'oui';
    c[hmdbNorm(rows[i][0])] = ign ? [null] : [String(rows[i][1] || rows[i][0]), +rows[i][2] || 0, String(rows[i][3] || ''), String(rows[i][4] || '')];
  }
  return c;
}

function library_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('lib');
  if (hit) return JSON.parse(hit);
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Vidéothèque');
  var res = { library: [], updated: PropertiesService.getScriptProperties().getProperty('scanDate') || '' };
  if (sh) {
    var rows = sh.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) if (rows[i][0]) res.library.push([String(rows[i][0]), +rows[i][1] || 0, String(rows[i][2]), String(rows[i][3]), String(rows[i][4]), +rows[i][5] || 0, String(rows[i][6] || ''), +rows[i][7] || 0, +rows[i][8] || 0, +rows[i][9] || 0]);
  }
  try { cache.put('lib', JSON.stringify(res), 21600); } catch (err) {}
  return res;
}

function doGet(e) {
  if (e.parameter.action === 'paths') {
    if (!user_(e.parameter.code)) return json_({ ok: false, error: 'code' });
    var ps = SpreadsheetApp.getActive().getSheetByName('Chemins'), map = {};
    if (ps && ps.getLastRow() > 1) ps.getRange(2, 1, ps.getLastRow() - 1, Math.min(5, ps.getMaxColumns())).getValues().forEach(function (r) {
      var k = r[0] + '|' + (+r[1] || 0); (map[k] = map[k] || []).push([String(r[2]), String(r[3]), String(r[4] || '')]);
    });
    return json_({ ok: true, paths: map });
  }
  // Le PC demande s'il doit scanner (bouton « Mettre à jour » du site)
  if (e.parameter.action === 'scanStatus') {
    var pr = PropertiesService.getScriptProperties();
    return json_({ ok: true, requested: pr.getProperty('scanReq') || '', last: pr.getProperty('scanDate') || '' });
  }
  if (e.parameter.action === 'library') { var l = library_(); return json_({ ok: true, library: l.library, updated: l.updated }); }
  var u = user_(e.parameter.code);
  if (!u) return json_({ ok: false, error: 'code' });
  var data = load_();
  return json_({ ok: true, user: u, statuts: data.statuts, demandes: data.demandes });
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'json' }); }
  var u = user_(body.code);
  if (!u) return json_({ ok: false, error: 'code' });
  // Debrid-Link : hors du verrou (appel réseau), réservé aux membres de la famille
  if (body.action === 'debrid') { try { return json_(debrid_(body.ip)); } catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); } }
  var admin = u.role === 'admin';
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Correction manuelle de la fiche TMDB d'un titre (partagée par toute la famille)
    if (body.action === 'requestScan') {
      PropertiesService.getScriptProperties().setProperty('scanReq', u.nom + ' ' + today_());
      // Debrid-Link : on oublie la liste en mémoire pour relire la seedbox tout de suite
      PropertiesService.getScriptProperties().setProperty('debridGen', String(Date.now()));
      return json_({ ok: true });
    }

    if (body.action === 'setMatch') {
      var mk = String(body.key || ''), ref = String(body.ref || '');
      if (!mk || (ref && !/^(tv|movie):\d+$/.test(ref))) return json_({ ok: false, error: 'ref' });
      var fsh = sheetOrCreate_('Fiches', ['Clé (titre|année)', 'Fiche TMDB', 'Par', 'Date']);
      var fr = fsh.getDataRange().getValues(), at = -1;
      for (var q = 1; q < fr.length; q++) if (String(fr[q][0]) === mk) { at = q + 1; break; }
      if (!ref) { if (at > 0) fsh.deleteRow(at); }
      else if (at > 0) fsh.getRange(at, 2, 1, 3).setValues([[ref, u.nom, today_()]]);
      else fsh.appendRow([mk, ref, u.nom, today_()]);
      return json_({ ok: true });
    }

    if (body.action === 'setStatus') {
      var key = String(body.key || '');
      if (!key) return json_({ ok: false, error: 'key' });
      var st = String(body.statut || '');
      if (st && FILM_STATUSES.indexOf(st) < 0) return json_({ ok: false, error: 'statut' });
      var sh = sheet_('Statuts');
      var rows = sh.getDataRange().getValues();
      var row = -1;
      for (var i = 1; i < rows.length; i++) if (String(rows[i][0]) === key) { row = i + 1; break; }
      if (!st) { if (row > 0) sh.deleteRow(row); }
      else if (row > 0) sh.getRange(row, 3, 1, 3).setValues([[st, u.nom, today_()]]);
      else sh.appendRow([key, String(body.titre || ''), st, u.nom, today_()]);
      return json_({ ok: true });
    }

    if (body.action === 'scan') {
      // Scan partiel (box / tablette : WD seulement) : les autres disques reprennent leur dernière liste connue
      var roots = Array.isArray(body.roots) ? body.roots.map(String) : null;
      if (!admin && !(roots && roots.every(function (r) { return r === 'Z' || r === 'S'; }))) return json_({ ok: false, error: 'droits' });
      var files = body.files || [];
      var fsh = sheetOrCreate_('Fichiers', ['Racine', 'Chemin', 'Taille', 'Date', 'Audio', 'Sous-titres']);
      if (fsh.getMaxColumns() < 6) fsh.insertColumnsAfter(fsh.getMaxColumns(), 6 - fsh.getMaxColumns());
      if (roots) {
        if (fsh.getLastRow() < 2) return json_({ ok: false, error: 'Fais d\'abord un scan complet depuis l\'ACER' });
        fsh.getRange(2, 1, fsh.getLastRow() - 1, 6).getValues().forEach(function (r) {
          if (roots.indexOf(String(r[0])) < 0) files.push({ r: String(r[0]), p: String(r[1]), s: +r[2] || 0, m: +r[3] || 0, a: String(r[4] || ''), t: String(r[5] || '') });
        });
      }
      // Date d'arrivée : un fichier apparu sur le WD depuis le dernier scan compte comme ajouté maintenant,
      // même si sa date d'origine est ancienne (film déplacé de Whale, copie qui garde la date).
      var prevM = {}, nPrev = 0;
      var prevA = {};
      if (fsh.getLastRow() >= 2) fsh.getRange(2, 1, fsh.getLastRow() - 1, 6).getValues().forEach(function (r) { prevM[r[0] + '|' + r[1]] = +r[3] || 0; if (r[4] !== '') prevA[r[0] + '|' + r[1] + '|' + r[2]] = [String(r[4]), String(r[5] || '')]; nPrev++; });
      var nowMs = Date.now();
      files.forEach(function (f) {
        var k = f.r + '|' + f.p;
        // langues déjà lues lors d'un scan précédent (même fichier, même taille) : on les garde
        if ((f.a == null || f.a === '') && prevA[k + '|' + f.s]) { f.a = prevA[k + '|' + f.s][0]; f.t = prevA[k + '|' + f.s][1]; }
        if (k in prevM) f.m = Math.max(+f.m || 0, prevM[k]);
        else if (nPrev && (f.r === 'Z' || f.r === 'S')) f.m = Math.max(+f.m || 0, nowMs);
      });
      var lib = hmdbBuildLibrary(files, corrections_());
      if (!lib.length) return json_({ ok: false, error: 'aucun titre reconnu : rien n\'a été modifié' });
      var HEAD = ['Titre', 'Année', 'Catégorie', 'Saga', 'Emplacement', 'Ajouté (horodatage)', 'Langues', 'Go WD', 'Go Whale', 'Fichiers WD'];
      var vs = sheetOrCreate_('Vidéothèque', HEAD);
      if (vs.getMaxColumns() < HEAD.length) vs.insertColumnsAfter(vs.getMaxColumns(), HEAD.length - vs.getMaxColumns());
      vs.getRange(1, 1, 1, HEAD.length).setValues([HEAD]);
      vs.getRange(2, 1, Math.max(vs.getMaxRows() - 1, 1), HEAD.length).clearContent();
      if (lib.length) {
        if (vs.getMaxRows() < lib.length + 1) vs.insertRowsAfter(vs.getMaxRows(), lib.length + 1 - vs.getMaxRows());
        // complète chaque ligne à 10 colonnes (au cas où Parse.gs serait une ancienne version)
        vs.getRange(2, 1, lib.length, HEAD.length).setValues(lib.map(function (r) { var x = r.slice(0, HEAD.length); while (x.length < HEAD.length) x.push(''); return x; }));
      }
      var dispo = fulfilRequests_(lib);
      // liste brute des fichiers, pour les prochains scans partiels (onglet masqué)
      fsh.getRange(2, 1, Math.max(fsh.getMaxRows() - 1, 1), 6).clearContent();
      if (files.length) {
        if (fsh.getMaxRows() < files.length + 1) fsh.insertRowsAfter(fsh.getMaxRows(), files.length + 1 - fsh.getMaxRows());
        fsh.getRange(2, 1, files.length, 6).setValues(files.map(function (f) { return [f.r, f.p, f.s || 0, f.m || 0, f.a == null ? '' : String(f.a), f.t == null ? '' : String(f.t)]; }));
      }
      try { fsh.hideSheet(); } catch (err) {}
      // Chemins des fichiers (privé : servi uniquement avec un code famille, onglet masqué)
      var cs = sheetOrCreate_('Chemins', ['Titre', 'Année', 'Racine', 'Chemin', 'Sous-titres']);
      if (cs.getMaxColumns() < 5) cs.insertColumnsAfter(cs.getMaxColumns(), 5 - cs.getMaxColumns());
      cs.getRange(1, 1, 1, 5).setValues([['Titre', 'Année', 'Racine', 'Chemin', 'Sous-titres']]);
      cs.getRange(2, 1, Math.max(cs.getMaxRows() - 1, 1), 5).clearContent();
      var pth = lib.paths || [];
      if (pth.length) {
        if (cs.getMaxRows() < pth.length + 1) cs.insertRowsAfter(cs.getMaxRows(), pth.length + 1 - cs.getMaxRows());
        cs.getRange(2, 1, pth.length, 5).setValues(pth.map(function (r) { var x = r.slice(0, 5); while (x.length < 5) x.push(''); return x; }));
      }
      try { cs.hideSheet(); } catch (err) {}
      var stamp = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd HH:mm');
      PropertiesService.getScriptProperties().setProperty('scanDate', stamp);
      if (!roots) PropertiesService.getScriptProperties().deleteProperty('scanReq');
      CacheService.getScriptCache().remove('lib');
      return json_({ ok: true, titres: lib.length, fichiers: (body.files || []).length, date: stamp, dispo: dispo });
    }

    if (body.action === 'addRequest') {
      var titre = String(body.titre || '').slice(0, 200);
      if (!titre) return json_({ ok: false, error: 'titre' });
      var tmdb = String(body.tmdb || ''), annee = String(body.annee || '');
      var lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        // Refuse une demande déjà présente (même TMDB, ou même titre + année), sauf si elle a été refusée
        if (tmdb || annee) {
          var ex = sheet_('Demandes').getDataRange().getValues();
          for (var k = 1; k < ex.length; k++) {
            if (String(ex[k][8]) === 'refuse') continue;
            if ((tmdb && String(ex[k][4]) === tmdb) || (!tmdb && String(ex[k][1]) === titre && String(ex[k][3]) === annee))
              return json_({ ok: false, error: 'doublon', par: String(ex[k][6]), statut: String(ex[k][8]) });
          }
        }
        var id = Utilities.getUuid().slice(0, 8);
        sheet_('Demandes').appendRow([id, titre, String(body.orig || '').slice(0, 200), String(body.annee || ''),
        String(body.tmdb || ''), String(body.affiche || ''), u.nom, today_(), 'demande', String(body.note || '').slice(0, 300)]);
        SpreadsheetApp.flush();
      } finally { lock.releaseLock(); }
      return json_({ ok: true, id: id });
    }

    if (body.action === 'updateRequest' || body.action === 'deleteRequest') {
      var dsh = sheet_('Demandes');
      var drows = dsh.getDataRange().getValues();
      for (var j = 1; j < drows.length; j++) {
        if (String(drows[j][0]) !== String(body.id)) continue;
        var owner = String(drows[j][6]) === u.nom;
        if (body.action === 'deleteRequest') {
          if (!admin && !(owner && String(drows[j][8]) === 'demande')) return json_({ ok: false, error: 'droits' });
          dsh.deleteRow(j + 1);
          return json_({ ok: true });
        }
        if (!admin) return json_({ ok: false, error: 'droits' });
        if (REQ_STATUSES.indexOf(String(body.statut)) < 0) return json_({ ok: false, error: 'statut' });
        dsh.getRange(j + 1, 9).setValue(String(body.statut));
        return json_({ ok: true });
      }
      return json_({ ok: false, error: 'introuvable' });
    }

    return json_({ ok: false, error: 'action' });
  } finally {
    lock.releaseLock();
  }
}


/* ---------- Debrid-Link (seedbox) ----------
 * La clé API reste ici, jamais dans le site public.
 * Réglage : Paramètres du projet > Propriétés du script > DEBRID_KEY = ta clé API Debrid-Link.
 * Renvoie les fichiers vidéo des torrents terminés, avec leur lien direct de lecture.
 */
function debrid_(ip) {
  var key = PropertiesService.getScriptProperties().getProperty('DEBRID_KEY');
  if (!key) return { ok: false, error: 'nokey' };
  ip = /^[0-9a-fA-F.:]{3,45}$/.test(String(ip || '')) ? String(ip) : '';
  var cache = CacheService.getScriptCache(), ck = 'debrid:' + (PropertiesService.getScriptProperties().getProperty('debridGen') || '') + ':' + ip;
  var n = +(cache.get(ck + ':n') || 0);
  if (n) {
    var keys = []; for (var k = 0; k < n; k++) keys.push(ck + ':' + k);
    var parts = cache.getAll(keys), txt0 = '';
    for (var k2 = 0; k2 < n; k2++) { if (parts[ck + ':' + k2] == null) { txt0 = null; break; } txt0 += parts[ck + ':' + k2]; }
    if (txt0) return { ok: true, files: JSON.parse(txt0), cached: true };
  }
  var files = [], VID = /\.(mkv|mp4|avi|m4v|mov|ts|wmv)$/i;
  for (var page = 0; page < 200; page++) {
    var url = 'https://debrid-link.com/api/v2/seedbox/list?perPage=50&page=' + page + (ip ? '&ip=' + encodeURIComponent(ip) : '');
    var r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
    var j;
    try { j = JSON.parse(r.getContentText()); } catch (e) { return { ok: false, error: 'réponse illisible (' + r.getResponseCode() + ')' }; }
    if (!j.success) return { ok: false, error: j.error || ('HTTP ' + r.getResponseCode()) };
    var list = j.value || [];
    list.forEach(function (t) {
      if ((t.downloadPercent || 0) < 100) return;
      (t.files || []).forEach(function (f) {
        if (!f.downloadUrl || !VID.test(f.name || '') || (f.size || 0) < 50 * 1024 * 1024) return;
        files.push({ tid: String(t.id), t: String(t.name || ''), c: +t.created || 0, n: String(f.name), s: +f.size || 0, u: String(f.downloadUrl) });
      });
    });
    var pg = j.pagination || {};
    if (list.length < 50 || pg.next === -1 || (pg.pages && page + 1 >= pg.pages)) break;
  }
  // Mémoire de 10 min, découpée en morceaux (le cache Google limite chaque valeur à 100 Ko)
  var txt = JSON.stringify(files), CH = 90000, put = {}, c = 0;
  for (var i = 0; i < txt.length; i += CH) put[ck + ':' + (c++)] = txt.slice(i, i + CH);
  put[ck + ':n'] = String(c);
  if (c < 900) try { cache.putAll(put, 600); } catch (e) {}
  return { ok: true, files: files };
}

/* À lancer une fois depuis l'éditeur (bouton Exécuter) : Google demande alors l'autorisation
 * « Se connecter à un service externe », nécessaire pour interroger Debrid-Link.
 * Le résultat s'affiche dans le journal d'exécution. */
function testDebrid() {
  var r = debrid_('');
  Logger.log(r.ok ? ('OK : ' + r.files.length + ' fichier(s) vidéo. Exemple : ' + (r.files[0] ? r.files[0].n : '—')) : ('Erreur : ' + r.error));
}
