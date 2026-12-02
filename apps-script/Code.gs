/**
 * =====================================================================
 *  ICTD Weekly Status Report — secured web app
 *  Built on SRU Secure Access Kit v1.4
 *  Access: Sulaiman Al Rajhi University Google accounts (@sr.edu.sa),
 *          further restricted to the AllowedUsers list.
 *  ICTD — ITOC
 * ---------------------------------------------------------------------
 *  Files:  Code.gs · Index.html · Logos.html · Denied.html
 *  Bind:   open the sheet "ICTD Weekly Status Report - Data"
 *          -> Extensions > Apps Script
 *  Deploy: Deploy > New deployment > Web app
 *          Execute as: Me
 *          Who has access: Anyone within Sulaiman Al Rajhi University
 * ---------------------------------------------------------------------
 *  WHY THE n8n CALLS MOVED HERE
 *  The page used to call four n8n webhooks straight from the browser, so
 *  those URLs sat in page source on a public GitHub Pages site — anyone
 *  could read every report, overwrite rows, upload into the university
 *  Drive folder, or mail the CIO. They are now called from this file with
 *  UrlFetchApp, behind requireSruUser_(). The browser never sees them.
 * =====================================================================
 */

/* ▼▼▼ CONFIG — change per platform ▼▼▼ */
const APP_NAME       = 'التقرير الأسبوعي لحالة تقنية المعلومات';
const APP_NAME_EN    = 'ICTD Weekly Status Report';
const APP_VERSION    = '7.0';
const ALLOWED_DOMAIN = 'sr.edu.sa';
const FAVICON_URL    = 'https://ictsru.github.io/ITOC/assets/itoc-logo.png';

/* n8n endpoints — server-side only. Never expose these to the page. */
const N8N_BASE    = 'https://elmahdy2020.app.n8n.cloud/webhook';
const N8N_SUBMIT  = N8N_BASE + '/ictd-submit';
const N8N_DATA    = N8N_BASE + '/ictd-data';
const N8N_UPLOAD  = N8N_BASE + '/ictd-upload';
const N8N_MAILER  = N8N_BASE + '/ictd-report-email';
const N8N_ACCESS_REQUEST = N8N_BASE + '/ictd-access-request';   // emails the owner when a user requests access
const N8N_TIMEOUT_NOTE = 'UrlFetchApp has a fixed timeout; large uploads may need a retry.';

/* Access log */
const LOG_ENABLED        = true;
const LOG_SPREADSHEET_ID = '';            // '' = the spreadsheet this script is bound to
const SHEET_LOG          = 'AccessLog';
const LOG_TIMEZONE       = 'Asia/Riyadh';
const LOG_DEDUP_MINUTES  = 30;
const LOG_RETENTION_DAYS = 180;

/* Access list (who may open the platform) */
const ACCESS_MODE           = 'LIST';     // 'LIST' = only active emails below · 'DOMAIN' = any @sr.edu.sa
const ACCESS_SPREADSHEET_ID = '';
const SHEET_ACCESS          = 'AllowedUsers';
const OWNER_EMAILS          = ['m.elmahdy@sr.edu.sa'];

/**
 * Default access list. Left at the full ICTD team on purpose: the weekly
 * report is filled by every sector manager and read by the CIO. Trim this
 * array before the first setupAccessList() run if you want it narrower —
 * removing a line later needs the AllowedUsers row removed too.
 */
const DEFAULT_ALLOWED = [
  // [email, name, role, notes]
  ['nabounar@sr.edu.sa',    'Nasser Abounar',  'admin', 'CIO — reads the compiled report'],
  ['m.elmahdy@sr.edu.sa',   'Mohamed ElMahdy', 'admin', 'Owner — IT Operations Manager'],
  ['n.nawaz@sr.edu.sa',     'Mohamed Nawaz',   'user',  'SOC'],
  ['m.omar@sr.edu.sa',      '',                'user',  ''],
  ['m.saleh@sr.edu.sa',     'Mohamed Saleh',   'user',  'AAU'],
  ['a.alrowedan@sr.edu.sa', 'Ammar Al Rowedan','user',  'NOC'],
  ['n.alrashidi@sr.edu.sa', 'Nayed Alrashidi', 'user',  ''],
  ['a.alawaji@sr.edu.sa',   'Abd Alazez Al Awaji', 'user', ''],
  ['a.alaqeel@sr.edu.sa',   'Azzam Al Aqeel',  'user',  'Event Support'],
  ['a.alolayan@sr.edu.sa',  '',                'user',  ''],
  ['s.albusayli@sr.edu.sa', '',                'user',  ''],
  ['i.almutairi@sr.edu.sa', '',                'user',  '']
];
const ACCESS_CACHE_SECONDS = 120;

/* ---------------- Sector ownership (who may SAVE what) ---------------
 * From Access_weekely_report_matrix.xlsx. Being on AllowedUsers lets you
 * OPEN the report and read everything; this decides who may overwrite a
 * given sector's row, so two managers can no longer clobber each other.
 *
 * 'ALL'  = any allow-listed user may save that sector.
 * SECTOR_SUPER_EDITORS may save every sector (the matrix's "Or by Mahdy").
 *
 * Seeded into the SectorOwners tab by setupSectorOwners(); after that the
 * TAB is the source of truth and this array is only used to re-seed.
 */
const SHEET_OWNERS = 'SectorOwners';
const SECTOR_SUPER_EDITORS = ['m.elmahdy@sr.edu.sa'];
const DEFAULT_SECTOR_OWNERS = [
  // [sector code, label, owners ('ALL' or e-mails separated by commas), notes]
  ['NOC',       'NOC',             'n.nawaz@sr.edu.sa',     'matrix: n.nawaz'],
  ['SOC',       'SOC',             'n.nawaz@sr.edu.sa',     'matrix: n.nawaz'],
  ['DSSC',      'DSSC',            'm.omar@sr.edu.sa',      'matrix: m.omar'],
  ['AAU',       'AAU',             'm.saleh@sr.edu.sa',     'matrix: m.saleh'],
  ['FemaleSection', 'Female Section', 's.albusayli@sr.edu.sa, i.almutairi@sr.edu.sa, a.alolayan@sr.edu.sa', 'Female Section — 3 owners'],
  ['Events',    'Event Support',   'ALL',                   'matrix: All'],
  ['CoffeeIT',  'Coffee with IT',  'ALL',                   'matrix: All'],
  ['ITOC',      'ITOC',            'm.elmahdy@sr.edu.sa',   'matrix: mahdy (was M. ElMahdy)'],
  ['Ammar',     'Ammar',           'a.alrowedan@sr.edu.sa', 'matrix: Ammar'],
  ['Nayed',     'Nayed',           'n.alrashidi@sr.edu.sa', 'matrix: Nayed'],
  ['AbdAlazez', 'Abd Alazez',      'a.alawaji@sr.edu.sa',   'matrix: Abd Alazez'],
  ['Azzam',     'Azzam',           'a.alaqeel@sr.edu.sa',   'matrix: Azzam']
];
const OWNERS_HEADERS = ['sector', 'label', 'owners', 'notes'];
/* ▲▲▲ CONFIG ▲▲▲ */

const LOG_HEADERS = ['timestamp', 'date', 'time', 'day', 'email', 'result', 'version'];
const DAYS_AR_    = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/* ----------------------------- Web app ------------------------------ */

function doGet() {
  runOneTimeMaintenance_();
  const email = currentEmail_();
  const status = accessStatus_(email);
  if (status !== 'ok') {
    logAccess_(email || '(unknown)', status === 'list' ? 'not-listed' : 'denied');
    const d = HtmlService.createTemplateFromFile('Denied');
    d.appName = APP_NAME; d.appNameEn = APP_NAME_EN;
    d.userEmail = email || '';
    d.reason = status;
    return d.evaluate().setTitle(APP_NAME + ' | غير مصرح')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  logAccess_(email, 'granted');

  const t = HtmlService.createTemplateFromFile('Index');
  t.appName   = APP_NAME;
  t.appNameEn = APP_NAME_EN;
  t.version   = APP_VERSION;
  t.userEmail = email;
  t.dataJson  = safeJson_(getInitialData_());
  const out = t.evaluate().setTitle(APP_NAME_EN + ' | ' + APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  if (FAVICON_URL) out.setFaviconUrl(FAVICON_URL);
  return out;
}

/**
 * Rendered into the page so the dashboard paints without a round trip.
 * A failure here must not stop the page loading — the client falls back
 * to calling apiGetData() itself.
 */
function getInitialData_() {
  try {
    return {
      rows: n8nGet_(N8N_DATA),
      editable: editableSectors_(currentEmail_()),
      isAdmin: isAdmin_(currentEmail_()),
      userEmail: currentEmail_(),
      userName: currentUserName_(currentEmail_()),
      defaultSector: defaultSectorForEmail_(currentEmail_()),
      loadedAt: new Date().toISOString()
    };
  } catch (e) {
    console.error('getInitialData_ failed: ' + e);
    return { rows: [], editable: editableSectors_(currentEmail_()), isAdmin: isAdmin_(currentEmail_()), userEmail: currentEmail_(), userName: currentUserName_(currentEmail_()), defaultSector: defaultSectorForEmail_(currentEmail_()), error: String(e && e.message || e) };
  }
}

/* ------------------- Server calls from the page --------------------- */
/*  Every one starts with requireSruUser_(). The page-load check alone is
 *  not enough: google.script.run is reachable independently of doGet.   */

/** Read every submission row. */
function apiGetData() {
  requireSruUser_();
  return n8nGet_(N8N_DATA);
}

/** Upsert one sector's weekly report. */
function apiSubmit(payload) {
  const email = requireSruUser_();
  if (!payload || typeof payload !== 'object') throw new Error('Invalid payload');

  // Ownership check — the real guard. The page also hides the Save button,
  // but google.script.run is reachable without the page.
  const sector = String(payload.sector || '');
  if (!canEditSector_(email, sector)) {
    throw new Error('لا تملك صلاحية حفظ هذا القطاع — You are not an owner of "' +
                    sectorLabel_(sector) + '". Ask its owner, or Mohamed ElMahdy, to save it.');
  }
  // Stamp the signed-in account so the sheet records who actually saved it,
  // independent of whatever the form's "Submitted By" dropdown says.
  payload.savedBy = email;
  return n8nPost_(N8N_SUBMIT, payload);
}

/** Upload one attachment (base64) and return its shared link. */
function apiUpload(file) {
  requireSruUser_();
  if (!file || !file.fileData) throw new Error('No file supplied');
  const out = n8nPost_(N8N_UPLOAD, {
    fileName: String(file.fileName || 'attachment'),
    mimeType: String(file.mimeType || 'application/octet-stream'),
    fileData: String(file.fileData)
  });
  const url = out && (out.url || (Array.isArray(out) && out[0] && out[0].url));
  if (!url) throw new Error('Upload succeeded but no link was returned');
  return { url: url };
}

/** Which sectors the signed-in user may save. */
function apiEditableSectors() {
  return editableSectors_(requireSruUser_());
}

/** Email the compiled report for one week to the CIO. */
function apiSendEmail(week) {
  requireSruUser_();
  return n8nPost_(N8N_MAILER, { week: String(week || '') });
}

/* --------------------------- n8n transport -------------------------- */

function n8nGet_(url) {
  const res = UrlFetchApp.fetch(url, { method: 'get', muteHttpExceptions: true });
  return parseN8n_(res, url);
}

function n8nPost_(url, body) {
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  return parseN8n_(res, url);
}

function parseN8n_(res, url) {
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    console.error('n8n ' + code + ' from ' + url + ': ' + text.slice(0, 300));
    throw new Error('The automation service returned ' + code + '. Please try again.');
  }
  if (!text) return {};
  try { return JSON.parse(text); }
  catch (e) { return { raw: text }; }
}

/* ------------------------------ Access ------------------------------ */

function currentEmail_() {
  return String(Session.getActiveUser().getEmail() || '').toLowerCase();
}
function isAllowed_(email) {
  return !!email && email.endsWith('@' + ALLOWED_DOMAIN);
}
function requireSruUser_() {
  const email = currentEmail_();
  const status = accessStatus_(email);
  if (status === 'domain') throw new Error('غير مصرح — الدخول لمنسوبي الجامعة فقط');
  if (status === 'list') throw new Error('غير مصرح — حسابك غير مضاف إلى قائمة المصرّح لهم');
  return email;
}

/* ---------------------------- Access list --------------------------- */

const ACCESS_HEADERS = ['email', 'name', 'role', 'active', 'notes'];

/** 'ok' | 'domain' (not @sr.edu.sa) | 'list' (not on the active list) */
function accessStatus_(email) {
  if (!isAllowed_(email)) return 'domain';
  if (ACCESS_MODE !== 'LIST') return 'ok';
  if (OWNER_EMAILS.map(e => e.toLowerCase()).indexOf(email) !== -1) return 'ok';
  return allowedEmails_().indexOf(email) !== -1 ? 'ok' : 'list';
}

function allowedEmails_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('acl_v1');
  if (hit) return JSON.parse(hit);
  let list = [];
  try {
    const sh = accessSheet_(false);
    if (sh && sh.getLastRow() > 1) {
      list = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues()
        .filter(r => r[0] && r[3] !== false && String(r[3]).toUpperCase() !== 'FALSE')
        .map(r => String(r[0]).trim().toLowerCase());
    }
  } catch (e) { console.error('allowedEmails_ failed: ' + e); }
  cache.put('acl_v1', JSON.stringify(list), ACCESS_CACHE_SECONDS);
  return list;
}

function accessSheet_(create) {
  const ss = ACCESS_SPREADSHEET_ID ? SpreadsheetApp.openById(ACCESS_SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_ACCESS);
  if (!sh && create) {
    sh = ss.insertSheet(SHEET_ACCESS);
    sh.getRange(1, 1, 1, ACCESS_HEADERS.length).setValues([ACCESS_HEADERS])
      .setFontWeight('bold').setFontColor('#ffffff').setBackground('#501e8c');
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
    [260, 200, 100, 70, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w));
    sh.getRange(2, 4, 300, 1).insertCheckboxes();
    sh.getRange('A1').setNote('البريد الجامعي كاملًا — name@sr.edu.sa');
    sh.getRange('C1').setNote('admin / user');
    sh.getRange('D1').setNote('ألغِ العلامة لإيقاف الوصول دون حذف الصف');
  }
  return sh;
}

/** Run once from the editor: creates AllowedUsers and seeds the team. */
function setupAccessList() {
  const sh = accessSheet_(true);
  const n = Math.max(sh.getLastRow() - 1, 0);
  const data = n ? sh.getRange(2, 1, n, 5).getValues() : [];

  const kept = data.filter(r => String(r[0]).trim())
    .map(r => [String(r[0]).trim(), r[1], r[2], r[3] === true || String(r[3]).toUpperCase() === 'TRUE', r[4]]);
  const have = kept.map(r => r[0].toLowerCase());

  const seed = OWNER_EMAILS.map(e => [e, 'Owner', 'admin', 'owner'])
    .concat(typeof DEFAULT_ALLOWED !== 'undefined' ? DEFAULT_ALLOWED : []);
  let added = 0;
  seed.forEach(r => {
    const e = String(r[0]).trim().toLowerCase();
    if (e && have.indexOf(e) === -1) {
      kept.push([e, r[1] || '', r[2] || 'user', true, r[3] || 'added by setupAccessList']);
      have.push(e); added++;
    }
  });

  if (n) sh.getRange(2, 1, n, 5).clearContent();
  const rows = Math.max(n, kept.length, 50);
  sh.getRange(2, 4, rows, 1).insertCheckboxes();
  if (kept.length) sh.getRange(2, 1, kept.length, 5).setValues(kept);

  CacheService.getScriptCache().remove('acl_v1');
  console.log('AllowedUsers ready: ' + kept.length + ' entries (' + added + ' added).');
  try { SpreadsheetApp.getActive().toast('قائمة المصرّح لهم جاهزة: ' + kept.length + ' بريدًا (أُضيف ' + added + ').', SHEET_ACCESS, 8); } catch (e) {}
}

/* ------------------------- Sector ownership ------------------------- */

/** {sectorCode: ['ALL'] | ['a@x','b@x']} from the SectorOwners tab. */
function sectorOwners_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('owners_v1');
  if (hit) return JSON.parse(hit);

  let map = {};
  try {
    const sh = ownersSheet_(false);
    if (sh && sh.getLastRow() > 1) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(r => {
        const code = String(r[0] || '').trim();
        if (!code) return;
        const raw = String(r[2] || '').trim();
        map[code] = raw.toUpperCase() === 'ALL'
          ? ['ALL']
          : raw.split(/[,;\s]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
      });
    }
  } catch (e) { console.error('sectorOwners_ failed: ' + e); }

  // Tab missing or empty: fall back to the matrix so a fresh install is
  // still enforced rather than silently open.
  if (!Object.keys(map).length) {
    DEFAULT_SECTOR_OWNERS.forEach(r => {
      map[r[0]] = String(r[2]).toUpperCase() === 'ALL'
        ? ['ALL']
        : String(r[2]).split(/[,;\s]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
    });
  }
  cache.put('owners_v1', JSON.stringify(map), ACCESS_CACHE_SECONDS);
  return map;
}

function canEditSector_(email, sector) {
  if (!email || !sector) return false;
  email = email.toLowerCase();
  if (SECTOR_SUPER_EDITORS.map(e => e.toLowerCase()).indexOf(email) !== -1) return true;
  const owners = sectorOwners_()[sector];
  if (!owners) return false;              // unknown sector: refuse, never default open
  if (owners.indexOf('ALL') !== -1) return true;
  return owners.indexOf(email) !== -1;
}

function editableSectors_(email) {
  const map = sectorOwners_();
  return Object.keys(map).filter(code => canEditSector_(email, code));
}

function sectorLabel_(code) {
  for (let i = 0; i < DEFAULT_SECTOR_OWNERS.length; i++) {
    if (DEFAULT_SECTOR_OWNERS[i][0] === code) return DEFAULT_SECTOR_OWNERS[i][1];
  }
  return code || '(unknown)';
}

function ownersSheet_(create) {
  const ss = ACCESS_SPREADSHEET_ID ? SpreadsheetApp.openById(ACCESS_SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_OWNERS);
  if (!sh && create) {
    sh = ss.insertSheet(SHEET_OWNERS);
    sh.getRange(1, 1, 1, OWNERS_HEADERS.length).setValues([OWNERS_HEADERS])
      .setFontWeight('bold').setFontColor('#ffffff').setBackground('#0a6eaa');
    sh.setFrozenRows(1);
    [140, 180, 420, 320].forEach((w, i) => sh.setColumnWidth(i + 1, w));
    sh.getRange('A1').setNote('رمز القطاع كما في التطبيق — must match the app\'s sector code exactly');
    sh.getRange('C1').setNote('ALL أو قائمة بريد مفصولة بفواصل — ALL, or e-mails separated by commas');
  }
  return sh;
}

/** Run once: creates SectorOwners and seeds it from the access matrix. */
function setupSectorOwners() {
  const sh = ownersSheet_(true);
  const n = Math.max(sh.getLastRow() - 1, 0);
  const existing = n ? sh.getRange(2, 1, n, 4).getValues().filter(r => String(r[0]).trim()) : [];
  const have = existing.map(r => String(r[0]).trim());

  let added = 0;
  DEFAULT_SECTOR_OWNERS.forEach(r => {
    if (have.indexOf(r[0]) === -1) { existing.push(r.slice()); have.push(r[0]); added++; }
  });

  if (n) sh.getRange(2, 1, n, 4).clearContent();
  if (existing.length) sh.getRange(2, 1, existing.length, 4).setValues(existing);

  CacheService.getScriptCache().remove('owners_v1');
  console.log('SectorOwners ready: ' + existing.length + ' sectors (' + added + ' added).');
  try {
    SpreadsheetApp.getActive().toast('مصفوفة الصلاحيات جاهزة: ' + existing.length + ' قطاعًا (أُضيف ' + added + ').', SHEET_OWNERS, 8);
  } catch (e) {}
}

/* ===================================================================
 *  v6.0 — لوحة الصلاحيات (Access & Permissions panel) — admins only
 *  A UI over the two sheets that already drive access:
 *    AllowedUsers  — who may open the app (+ role admin/user, active)
 *    SectorOwners  — who may SAVE each sector
 *  Role model shown in the panel (mapped onto what the server enforces):
 *    Admin  = role 'admin' in AllowedUsers (or OWNER_EMAILS) — full control
 *    Editor = owns at least one sector in SectorOwners
 *    Viewer = allow-listed + active, owns no sector (read-only)
 *  Every function re-checks admin on the server — the hidden nav tab is
 *  only cosmetic, google.script.run is reachable without the page.
 * =================================================================== */

/** True if this email is an administrator (OWNER_EMAILS or an active admin row). */
/**
 * Display name for a signed-in email, used to pre-select "Submitted By".
 * Prefers the name on the access list; otherwise builds a readable name from
 * the email's local part (e.g. m.elmahdy -> "M Elmahdy").
 */
function currentUserName_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return '';
  try {
    var rows = allUsers_();
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].email === email && rows[i].name) return rows[i].name;
    }
  } catch (e) {}
  var local = email.split('@')[0] || '';
  return local.split(/[._-]+/).filter(String)
    .map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); })
    .join(' ');
}

/**
 * The sector to pre-select for a signed-in user: the sector they OWN, read
 * from the live SectorOwners map. "Everyone" sectors (ALL) are never used as a
 * personal default. A user who owns several gets the first in this priority
 * order; a user who owns none (e.g. the CIO) falls back to NOC.
 */
var DEFAULT_SECTOR_FALLBACK = 'NOC';
var DEFAULT_SECTOR_ORDER = ['ITOC', 'NOC', 'SOC', 'DSSC', 'AAU', 'FemaleSection', 'Ammar', 'Nayed', 'AbdAlazez', 'Azzam'];
function defaultSectorForEmail_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return DEFAULT_SECTOR_FALLBACK;
  var owners;
  try { owners = sectorOwners_(); } catch (e) { return DEFAULT_SECTOR_FALLBACK; }
  for (var i = 0; i < DEFAULT_SECTOR_ORDER.length; i++) {
    var o = owners[DEFAULT_SECTOR_ORDER[i]];
    if (!o || o.indexOf('ALL') !== -1) continue;
    if (o.indexOf(email) !== -1) return DEFAULT_SECTOR_ORDER[i];
  }
  return DEFAULT_SECTOR_FALLBACK;
}

/**
 * One-time cleanup: fully remove a user from the LIVE sheets (the tabs are the
 * source of truth after seeding, so editing the code defaults is not enough).
 * Deletes their AllowedUsers row and strips their e-mail from every
 * SectorOwners cell, then clears the access/owners caches. Idempotent and
 * guarded by a Script Property so it runs at most once per e-mail.
 */
function purgeRemovedUser_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return;
  // AllowedUsers: delete the matching row.
  try {
    var ash = accessSheet_(false);
    if (ash && ash.getLastRow() > 1) {
      var vals = ash.getRange(2, 1, ash.getLastRow() - 1, 1).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        if (String(vals[i][0] || '').trim().toLowerCase() === email) ash.deleteRow(i + 2);
      }
    }
  } catch (e) { console.error('purge users failed: ' + e); }
  // SectorOwners: strip the e-mail out of every owners cell.
  try {
    var osh = ownersSheet_(false);
    if (osh && osh.getLastRow() > 1) {
      var rng = osh.getRange(2, 3, osh.getLastRow() - 1, 1);
      var cells = rng.getValues(), changed = false;
      for (var j = 0; j < cells.length; j++) {
        var raw = String(cells[j][0] || '').trim();
        if (!raw || raw.toUpperCase() === 'ALL') continue;
        var kept = raw.split(/[,;\s]+/).map(function (e2) { return e2.trim(); })
          .filter(function (e2) { return e2 && e2.toLowerCase() !== email; });
        var joined = kept.join(', ');
        if (joined !== raw) { cells[j][0] = joined; changed = true; }
      }
      if (changed) rng.setValues(cells);
    }
  } catch (e) { console.error('purge owners failed: ' + e); }
  // Drop caches so the removal takes effect immediately.
  try {
    var c = CacheService.getScriptCache();
    c.remove('acl_v1'); c.remove('owners_v1'); c.remove('access_' + email);
  } catch (e) {}
}

function runOneTimeMaintenance_() {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('purge_aelnadi_done') === '1') return;
    purgeRemovedUser_('a.elnadi@sr.edu.sa');
    props.setProperty('purge_aelnadi_done', '1');
  } catch (e) { console.error('runOneTimeMaintenance_ failed: ' + e); }
}

function isAdmin_(email) {
  if (!email) return false;
  email = email.toLowerCase();
  if (OWNER_EMAILS.map(e => e.toLowerCase()).indexOf(email) !== -1) return true;
  var rows = allUsers_();
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].email === email) return rows[i].active && String(rows[i].role).toLowerCase() === 'admin';
  }
  return false;
}

function requireAdmin_() {
  var email = requireSruUser_();
  if (!isAdmin_(email)) throw new Error('هذه اللوحة متاحة للمشرفين فقط — Access & Permissions is for admins only.');
  return email;
}

/** All AllowedUsers rows (including inactive) as objects. */
function allUsers_() {
  var out = [];
  try {
    var sh = accessSheet_(false);
    if (sh && sh.getLastRow() > 1) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(function (r) {
        var email = String(r[0] || '').trim().toLowerCase();
        if (!email) return;
        out.push({
          email: email,
          name: String(r[1] || ''),
          role: String(r[2] || 'user').toLowerCase() === 'admin' ? 'admin' : 'user',
          active: r[3] === true || String(r[3]).toUpperCase() === 'TRUE',
          notes: String(r[4] || '')
        });
      });
    }
  } catch (e) { console.error('allUsers_ failed: ' + e); }
  return out;
}

/** Everything the panel needs in one call: users (with sectors + derived tier) and the sector list. */
function apiAdminListUsers() {
  requireAdmin_();
  var owners = sectorOwners_();                 // {code: ['ALL'] | [emails]}
  var sectorsOf = {};                           // email -> [codes] (excluding ALL sectors)
  Object.keys(owners).forEach(function (code) {
    var list = owners[code];
    if (list.indexOf('ALL') !== -1) return;
    list.forEach(function (e) { (sectorsOf[e] = sectorsOf[e] || []).push(code); });
  });
  // 'all' must reflect the LIVE sheet, not the default config — a sector that
  // was restricted to specific owners in the sheet (e.g. Female Section) would
  // otherwise still render as a locked "everyone" chip.
  var sectorMeta = [];
  DEFAULT_SECTOR_OWNERS.forEach(function (r) {
    var code = r[0];
    var live = owners[code];
    var isAll = live ? (live.indexOf('ALL') !== -1) : (String(r[2]).toUpperCase() === 'ALL');
    sectorMeta.push({ code: code, label: r[1], all: isAll });
  });
  // include any sector present in the tab but not in the default list
  Object.keys(owners).forEach(function (code) {
    if (!sectorMeta.some(function (s) { return s.code === code; })) sectorMeta.push({ code: code, label: code, all: owners[code].indexOf('ALL') !== -1 });
  });

  var users = allUsers_().map(function (u) {
    var secs = sectorsOf[u.email] || [];
    var admin = isAdmin_(u.email);
    var tier = admin ? 'admin' : (secs.length ? 'editor' : 'viewer');
    return { email: u.email, name: u.name, role: u.role, active: u.active, notes: u.notes, sectors: secs, tier: tier };
  });
  return { users: users, sectors: sectorMeta, me: currentEmail_() };
}

/** Add a new user or update an existing one's name/role/active. */
function apiAdminUpsertUser(u) {
  requireAdmin_();
  if (!u || !u.email) throw new Error('Email is required');
  var email = String(u.email).trim().toLowerCase();
  if (!/^[^@\s]+@sr\.edu\.sa$/.test(email)) throw new Error('Must be a full @sr.edu.sa address');
  var role = String(u.role).toLowerCase() === 'admin' ? 'admin' : 'user';
  var active = (u.active === false) ? false : true;
  var name = String(u.name || '');
  var notes = String(u.notes || '');

  var sh = accessSheet_(true);
  var last = sh.getLastRow();
  var rows = last > 1 ? sh.getRange(2, 1, last - 1, 5).getValues() : [];
  var found = -1;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === email) { found = i; break; }
  }
  if (found !== -1) {
    var row = 2 + found;
    if (!name) name = rows[found][1];             // keep existing name if none supplied
    if (!notes) notes = rows[found][4];
    sh.getRange(row, 1, 1, 5).setValues([[email, name, role, active, notes]]);
    sh.getRange(row, 4).insertCheckboxes();
  } else {
    var row2 = Math.max(last + 1, 2);
    sh.getRange(row2, 1, 1, 5).setValues([[email, name, role, active, notes || 'added via Access panel']]);
    sh.getRange(row2, 4).insertCheckboxes();
    sh.getRange(row2, 4).setValue(active);
  }
  CacheService.getScriptCache().remove('acl_v1');
  return { ok: true };
}

/** Flip a user's active flag. */
function apiAdminSetActive(email, active) {
  requireAdmin_();
  email = String(email || '').trim().toLowerCase();
  var sh = accessSheet_(true);
  var last = sh.getLastRow();
  var rows = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim().toLowerCase() === email) {
      sh.getRange(2 + i, 4).insertCheckboxes();
      sh.getRange(2 + i, 4).setValue(active === true);
      CacheService.getScriptCache().remove('acl_v1');
      return { ok: true };
    }
  }
  throw new Error('User not found: ' + email);
}

/** Set exactly which sectors this email owns (ALL-sectors are left untouched). */
function apiAdminSetSectors(email, codes) {
  requireAdmin_();
  email = String(email || '').trim().toLowerCase();
  if (!email) throw new Error('Email required');
  var want = {};
  (codes || []).forEach(function (c) { want[String(c)] = true; });

  var sh = ownersSheet_(true);
  var last = sh.getLastRow();
  if (last < 2) throw new Error('SectorOwners is empty — run setupSectorOwners first.');
  var data = sh.getRange(2, 1, last - 1, 4).getValues();
  for (var i = 0; i < data.length; i++) {
    var code = String(data[i][0]).trim();
    if (!code) continue;
    var raw = String(data[i][2] || '').trim();
    if (raw.toUpperCase() === 'ALL') continue;              // everyone already edits ALL sectors
    var list = raw.split(/[,;\s]+/).map(function (e) { return e.trim().toLowerCase(); }).filter(Boolean);
    var has = list.indexOf(email) !== -1;
    if (want[code] && !has) list.push(email);
    else if (!want[code] && has) list = list.filter(function (e) { return e !== email; });
    else continue;                                          // no change for this row
    data[i][2] = list.join(', ');
  }
  sh.getRange(2, 1, data.length, 4).setValues(data);
  CacheService.getScriptCache().remove('owners_v1');
  return { ok: true };
}

/* --------------------- Request access (Denied page) ----------------- *
 * A signed-in @sr.edu.sa user who is NOT on the allow list can ask to be
 * added. The email is sent through n8n (UrlFetchApp) — the SAME channel the
 * app already uses for the weekly report — so NO extra Google authorization
 * is ever required. Domain-gated, de-duplicated, and it never grants access
 * by itself.
 * ------------------------------------------------------------------- */
function requestAccess() {
  var email = currentEmail_();
  if (!isAllowed_(email)) throw new Error('غير متاح — هذه الخدمة لحسابات الجامعة (@' + ALLOWED_DOMAIN + ') فقط.');
  if (accessStatus_(email) === 'ok') return { ok: true, already: true };   // already has access

  // one request per user per 30 minutes
  var cache = CacheService.getScriptCache();
  var key = 'accessreq_' + email;
  if (cache.get(key)) return { ok: true, throttled: true };

  var when = Utilities.formatDate(new Date(), LOG_TIMEZONE, 'yyyy-MM-dd HH:mm');
  var subject = 'طلب صلاحية دخول — ' + APP_NAME_EN;
  var message =
    'طلب دخول جديد إلى منصة «' + APP_NAME + '» (' + APP_NAME_EN + ').\n\n' +
    'البريد الجامعي: ' + email + '\n' +
    'الوقت: ' + when + ' (Asia/Riyadh)\n\n' +
    'لإضافته: افتح صفحة «الصلاحيات» في التطبيق ثم «إضافة مستخدم»، أو أضف بريده إلى ورقة AllowedUsers.\n\n' +
    '— — —\n' +
    'New access request for ' + APP_NAME_EN + '.\nEmail: ' + email + '\nTime: ' + when + ' (Asia/Riyadh)\n' +
    'Add from the Access & Permissions page, or the AllowedUsers sheet.';

  // n8nPost_ throws on a non-2xx response, which the Denied page surfaces.
  n8nPost_(N8N_ACCESS_REQUEST, { email: email, time: when, subject: subject, message: message, replyTo: email });

  cache.put(key, '1', 30 * 60);
  try { logAccess_(email, 'request'); } catch (e) {}
  return { ok: true };
}

/* ---------------------------- Access log ---------------------------- */

function logAccess_(email, result) {
  if (!LOG_ENABLED) return;
  try {
    if (LOG_DEDUP_MINUTES > 0 && result === 'granted') {
      const cache = CacheService.getScriptCache();
      const key = 'log_' + email;
      if (cache.get(key)) return;
      cache.put(key, '1', LOG_DEDUP_MINUTES * 60);
    }
    const now = new Date();
    const f = p => Utilities.formatDate(now, LOG_TIMEZONE, p);
    getLogSheet_().appendRow([now, f('yyyy-MM-dd'), f('HH:mm:ss'), DAYS_AR_[Number(f('u')) % 7],
      email, result === 'granted' ? 'دخول' : (result === 'not-listed' ? 'غير مدرج' : (result === 'request' ? 'طلب صلاحية' : 'مرفوض')), APP_VERSION]);
  } catch (e) {
    console.error('logAccess_ failed: ' + e);
  }
}

function getLogSheet_() {
  const ss = LOG_SPREADSHEET_ID ? SpreadsheetApp.openById(LOG_SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('No spreadsheet: bind the script to a Sheet or set LOG_SPREADSHEET_ID');
  let sh = ss.getSheetByName(SHEET_LOG);
  if (!sh) {
    sh = ss.insertSheet(SHEET_LOG);
    sh.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS])
      .setFontWeight('bold').setFontColor('#ffffff').setBackground('#3a1464');
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
    sh.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    [170, 100, 80, 80, 260, 80, 70].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  }
  return sh;
}

function showLogSummary() {
  const sh = getLogSheet_();
  const ui = SpreadsheetApp.getUi();
  const last = sh.getLastRow();
  if (last < 2) { ui.alert('سجل الدخول', 'لا توجد سجلات بعد.', ui.ButtonSet.OK); return; }
  const since = new Date(Date.now() - 30 * 864e5);
  const rows = sh.getRange(2, 1, last - 1, LOG_HEADERS.length).getValues()
    .filter(r => r[0] instanceof Date && r[0] >= since && r[5] === 'دخول');
  const users = {};
  rows.forEach(r => { users[r[4]] = (users[r[4]] || 0) + 1; });
  const top = Object.keys(users).sort((a, b) => users[b] - users[a]).slice(0, 10)
    .map((u, i) => (i + 1) + '. ' + u + ' — ' + users[u]).join('\n');
  ui.alert('سجل الدخول — آخر 30 يومًا — ' + APP_NAME,
    'عدد الزيارات: ' + rows.length + '\nعدد المستخدمين: ' + Object.keys(users).length + '\n\nالأكثر دخولًا:\n' + (top || '—'),
    ui.ButtonSet.OK);
}

function purgeOldLogs() {
  const sh = getLogSheet_();
  const last = sh.getLastRow();
  let removed = 0;
  if (last > 1) {
    const cutoff = new Date(Date.now() - LOG_RETENTION_DAYS * 864e5);
    const stamps = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = stamps.length - 1; i >= 0; i--) {
      if (stamps[i][0] instanceof Date && stamps[i][0] < cutoff) { sh.deleteRow(i + 2); removed++; }
    }
  }
  SpreadsheetApp.getActive().toast('حُذف ' + removed + ' سجل أقدم من ' + LOG_RETENTION_DAYS + ' يومًا.', APP_NAME_EN, 6);
}

/**
 * Sheet menu. NOTE: one onOpen per Apps Script project. If you later add
 * the Weekly Report PDF mailer to this same project, merge its menu items
 * here rather than declaring a second onOpen.
 */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu(APP_NAME_EN)
      .addItem('إعداد قائمة المصرّح لهم (AllowedUsers)', 'setupAccessList')
      .addItem('إعداد مصفوفة صلاحيات القطاعات (SectorOwners)', 'setupSectorOwners')
      .addSeparator()
      .addItem('ملخص سجل الدخول (30 يومًا)', 'showLogSummary')
      .addItem('حذف سجلات الدخول القديمة', 'purgeOldLogs')
      .addSeparator()
      .addItem('عرض رابط المنصة', 'showWebAppUrl')
      .addToUi();
  } catch (e) { /* standalone script: no sheet UI */ }
}

function showWebAppUrl() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('رابط ' + APP_NAME, ScriptApp.getService().getUrl() || 'لم يُنشر بعد: Deploy ▸ New deployment ▸ Web app', ui.ButtonSet.OK);
}

/* ----------------------------- Helpers ------------------------------ */

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
function safeJson_(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/* ----------------------------- Diagnostics -------------------------- */

/** Run from the editor to confirm the four n8n endpoints answer. */
function testN8nEndpoints() {
  const out = [];
  try { const r = n8nGet_(N8N_DATA); out.push('DATA: ok, ' + (Array.isArray(r) ? r.length + ' rows' : 'non-array')); }
  catch (e) { out.push('DATA: FAILED — ' + e.message); }
  out.push('SUBMIT/UPLOAD/MAILER: not called here (they write or send). Use the page to test those.');
  console.log(out.join('\n'));
  return out.join('\n');
}
