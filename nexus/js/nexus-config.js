// ══════════════════════════════════════════════════════════════
//  js/nexus-config.js  —  Supabase connection + shared DB helpers
//  Include this FIRST in every page:
//    <script src="js/nexus-config.js"></script>
// ══════════════════════════════════════════════════════════════

// ┌─────────────────────────────────────────────────────────────┐
// │  PASTE YOUR SUPABASE CREDENTIALS HERE                       │
// │  Dashboard → Project Settings → API                        │
// └─────────────────────────────────────────────────────────────┘
const SUPABASE_URL  = 'https://qlckogwtpfznjsnjpqlx.supabase.co';
// This api key is public facing anyway so who cares
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFsY2tvZ3d0cGZ6bmpzbmpwcWx4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI3OTc0OTksImV4cCI6MjA4ODM3MzQ5OX0.fokbNPnEF0fBSj_GYc6XOzd4oXQd10lNuaLdCSKXMmM';

// ┌─────────────────────────────────────────────────────────────┐
// │  ADMIN PASSWORD — single source of truth for the whole site │
// │  SHA-256 hash of the admin password. Used by admin.html's   │
// │  own gate AND by requireAdmin()/nexusGate() on every page.  │
// │  To change: run  await _nexusSha256("yournewpassword")      │
// │  in the browser console (any page) and paste the result.    │
// │  admin.html's "Change Password" tool does this for you.     │
// └─────────────────────────────────────────────────────────────┘
const NEXUS_ADMIN_HASH = '1f8c16044419c48333715ae2a712e6e0a30722d3c56bc9f581496910af47df8d';
window.NEXUS_ADMIN_HASH = NEXUS_ADMIN_HASH;

// ══════════════════════════════════════════════════════════════
//  Low-level fetch wrapper — talks directly to Supabase REST API
//  No SDK needed; works from plain HTML files.
//  Pages use `db` (below), which is this object unless demo mode is on.
// ══════════════════════════════════════════════════════════════
const _supabaseDb = {
  // Signed-in users send their own token, so the database's access rules
  // (sql/supabase_auth.sql) see who they are. Everyone else uses the anon key.
  async _headers() {
    const token = (typeof nexusAccessToken === 'function' && await nexusAccessToken()) || SUPABASE_ANON;
    return {
      'Content-Type':  'application/json',
      'apikey':        SUPABASE_ANON,
      'Authorization': `Bearer ${token}`,
      'Prefer':        'return=representation',
    };
  },

  // SELECT — returns array
  async select(table, opts = {}) {
    let url = `${SUPABASE_URL}/rest/v1/${table}?select=*`;
    if (opts.order)  url += `&order=${opts.order}`;
    if (opts.filter) url += `&${opts.filter}`;
    const r = await fetch(url, { headers: await this._headers() });
    if (!r.ok) throw new Error(`DB select ${table}: ${await r.text()}`);
    return nexusCleanRows(await r.json(), table);
  },

  // INSERT — single row, returns inserted row
  async insert(table, row) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method:  'POST',
      headers: await this._headers(),
      body:    JSON.stringify(row),
    });
    if (!r.ok) throw new Error(`DB insert ${table}: ${await r.text()}`);
    const rows = await r.json();
    return Array.isArray(rows) ? rows[0] : rows;
  },

  // UPSERT — insert or update by primary key
  async upsert(table, row) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method:  'POST',
      headers: { ...(await this._headers()), 'Prefer': 'resolution=merge-duplicates,return=representation' },
      body:    JSON.stringify(row),
    });
    if (!r.ok) throw new Error(`DB upsert ${table}: ${await r.text()}`);
    const rows = await r.json();
    return Array.isArray(rows) ? rows[0] : rows;
  },

  // UPDATE by id
  async update(table, id, changes) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method:  'PATCH',
      headers: await this._headers(),
      body:    JSON.stringify(changes),
    });
    if (!r.ok) throw new Error(`DB update ${table}: ${await r.text()}`);
    const rows = await r.json();
    return Array.isArray(rows) ? rows[0] : rows;
  },

  // DELETE by id
  async delete(table, id) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method:  'DELETE',
      headers: await this._headers(),
    });
    if (!r.ok) throw new Error(`DB delete ${table}: ${await r.text()}`);
  },

  // DELETE all rows matching a filter  e.g. filter='currency_id=eq.cr'
  async deleteWhere(table, filter) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${filter}`, {
      method:  'DELETE',
      headers: await this._headers(),
    });
    if (!r.ok) throw new Error(`DB deleteWhere ${table}: ${await r.text()}`);
  },

  // Batch upsert (array of rows)
  async upsertMany(table, rows) {
    if (!rows.length) return [];
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method:  'POST',
      headers: { ...(await this._headers()), 'Prefer': 'resolution=merge-duplicates,return=representation' },
      body:    JSON.stringify(rows),
    });
    if (!r.ok) throw new Error(`DB upsertMany ${table}: ${await r.text()}`);
    return r.json();
  },

  // Call a Postgres function (sql/supabase_atomic.sql). Each call runs as
  // one transaction, so a multi-table save lands completely or not at all.
  async rpc(fn, args = {}) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method:  'POST',
      headers: await this._headers(),
      body:    JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`DB rpc ${fn}: ${await r.text()}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  },
};

// Every read goes through the row guard in nexus-utils.js (unsafe ids
// dropped, colours checked). seed-session-log.html loads no utils.
function nexusCleanRows(rows, table) {
  return typeof cleanDbRows === 'function' ? cleanDbRows(rows, table) : rows;
}

// Demo mode (?demo, see js/nexus-demo.js) swaps in the sample campaign held
// in this browser tab. It never talks to Supabase, and the site lock and
// admin password don't apply to it.
const NEXUS_DEMO = typeof isNexusDemo === 'function' && isNexusDemo();
const db = NEXUS_DEMO ? createDemoDb() : _supabaseDb;

// Sign-in state (js/nexus-auth.js). Resolves once the database has said
// whether auth is installed and what this user's role is.
const nexusAuthReady = (NEXUS_DEMO || typeof nexusAuthInit !== 'function')
  ? Promise.resolve()
  : nexusAuthInit(SUPABASE_URL, SUPABASE_ANON);

// ══════════════════════════════════════════════════════════════
//  PORTRAITS — Supabase Storage (sql/supabase_storage.sql)
//  party_members.photo holds a public URL in the "portraits" bucket.
//  Images are shrunk to a 512px JPEG first. Demo mode keeps them in the
//  tab as data: URLs, and so does an install without sign-in (legacy),
//  where the bucket's editor-only rules can't be met.
// ══════════════════════════════════════════════════════════════
const PORTRAIT_MAX_PX = 512;

// File/Blob or data: URL → JPEG Blob no larger than PORTRAIT_MAX_PX a side
async function nexusShrinkPortrait(src) {
  const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, PORTRAIT_MAX_PX / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('Could not encode the image')), 'image/jpeg', 0.85));
}

function _blobToDataUrl(blob) {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
}

// Shrinks and stores a portrait; returns the value for party_members.photo
async function nexusStorePortrait(memberId, src) {
  const jpeg = await nexusShrinkPortrait(src);
  if (nexusAccessNow().mode !== 'auth') return _blobToDataUrl(jpeg);
  const name = portraitFileName(memberId);
  const { apikey, Authorization } = await _supabaseDb._headers();
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${PORTRAIT_BUCKET}/${name}`, {
    method: 'POST',
    headers: { apikey, Authorization, 'Content-Type': 'image/jpeg', 'Cache-Control': '31536000' },
    body: jpeg,
  });
  if (!r.ok) throw new Error(`Portrait upload: ${await r.text()}`);
  return `${SUPABASE_URL}/storage/v1/object/public/${PORTRAIT_BUCKET}/${name}`;
}

// Best effort: removes a replaced portrait from the bucket. Ignores
// anything that isn't one of our bucket URLs (data:, demo/img/, …).
async function nexusDeletePortrait(url) {
  const path = portraitObjectPath(url, SUPABASE_URL);
  if (!path || NEXUS_DEMO) return;
  try {
    const { apikey, Authorization } = await _supabaseDb._headers();
    await fetch(`${SUPABASE_URL}/storage/v1/object/${PORTRAIT_BUCKET}/${path}`, { method: 'DELETE', headers: { apikey, Authorization } });
  } catch (e) { console.warn('Could not remove the old portrait:', e); }
}

// ══════════════════════════════════════════════════════════════
//  Config check — warns in console if credentials not set
// ══════════════════════════════════════════════════════════════
if (SUPABASE_URL.includes('YOUR_PROJECT_REF') || SUPABASE_ANON.includes('YOUR_ANON')) {
  console.warn(
    '%c[NEXUS] Supabase credentials not configured.\n' +
    'Open js/nexus-config.js and paste your Project URL and anon key.',
    'color:#f0a832;font-weight:bold;font-size:13px'
  );
}

// ══════════════════════════════════════════════════════════════
//  BACKDROP DRAG GUARD  — shared across all modals
//  A click on a modal's backdrop closes it, but pressing inside the
//  modal (e.g. selecting text in a field) and releasing outside also
//  fires a click on the backdrop. This blocks that click unless the
//  press AND the release were both on the backdrop itself.
//  Covers every .modal-backdrop, the .nxc-overlay dialogs below, and
//  anything marked data-backdrop, so new modals get it for free:
//  just close on `e.target === backdrop` as usual.
// ══════════════════════════════════════════════════════════════
const NEXUS_BACKDROP_SELECTOR = '.modal-backdrop, .nxc-overlay, [data-backdrop]';
let _nexusPressTarget = null, _nexusReleaseTarget = null;
window.addEventListener('pointerdown', e => { _nexusPressTarget = e.target; _nexusReleaseTarget = null; }, true);
window.addEventListener('pointerup',   e => { _nexusReleaseTarget = e.target; }, true);
window.addEventListener('click', e => {
  const t = e.target;
  if (!t || !t.matches || !t.matches(NEXUS_BACKDROP_SELECTOR)) return;
  if (e.detail === 0) return;   // keyboard/programmatic click, not a drag
  if (_nexusPressTarget === t && _nexusReleaseTarget === t) return;
  e.stopImmediatePropagation(); // capture phase on window: no handler below sees it
  e.preventDefault();
}, true);

// ══════════════════════════════════════════════════════════════
//  PLACEHOLDER FILL  — shared across all pages
//  Ctrl+→ in an EMPTY field marked data-fill types its placeholder
//  (or the data-fill value, when set) into it. Only empty fields, so
//  Ctrl+→ still jumps words once there's text. Mark only fields whose
//  placeholder is a real value ("1 action"), not a hint ("1d8, 8d6").
//  data-fill-from="<id>" copies that field's value instead, when set
//  (HP Current ← HP Max).
// ══════════════════════════════════════════════════════════════
document.addEventListener('keydown', e => {
  if (e.key !== 'ArrowRight' || !e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
  const el = e.target;
  if (!el || !el.matches || !el.matches('[data-fill]') || el.value !== '') return;
  const from = el.dataset.fillFrom && document.getElementById(el.dataset.fillFrom);
  const value = (from && from.value) || el.dataset.fill || el.placeholder;
  if (!value) return;
  e.preventDefault();
  el.value = value;
  el.dispatchEvent(new Event('input',  { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
});

// ══════════════════════════════════════════════════════════════
//  NEXUS CONFIRM DIALOG  — shared across all modules
//  Usage:
//    const confirmed = await nexusConfirm({
//      title:   'Remove Spell Scroll',          // bold top line
//      name:    'Scroll of Fireball',            // highlighted subject
//      message: 'This will permanently delete this loot item.',
//      danger:  true,                            // red confirm btn (default true)
//      confirmLabel: 'Remove',                   // button text (default 'Remove')
//      cancelLabel:  'Keep It',                  // button text (default 'Cancel')
//    });
//    if (!confirmed) return;
// ══════════════════════════════════════════════════════════════
// HTML-escapes text for the dialogs below. nexus-config.js loads before
// nexus-utils.js (and alone on some pages), so it can't rely on esc().
function _nexusEscape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nexusConfirm({ title, name, message, danger = true, confirmLabel = 'Remove', cancelLabel = 'Cancel', checkboxes = null } = {}) {
  return new Promise(resolve => {
    // Remove any existing dialog
    const existing = document.getElementById('nexusConfirmOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'nexusConfirmOverlay';
    overlay.className = 'nxc-overlay';
    overlay.innerHTML = `
      <div class="nxc-dialog" role="alertdialog" aria-modal="true" aria-labelledby="nxcTitle">
        <div class="nxc-header">
          <span class="nxc-icon">${danger ? '⚠' : '?'}</span>
          <span class="nxc-title" id="nxcTitle">${_nexusEscape(title || 'Confirm')}</span>
        </div>
        ${name ? `<div class="nxc-name">${_nexusEscape(name)}</div>` : ''}
        ${message ? `<div class="nxc-message">${_nexusEscape(message)}</div>` : ''}
        ${checkboxes && checkboxes.length ? `<div class="nxc-checkboxes">${checkboxes.map(cb =>
          `<label class="nxc-check-label">
            <input type="checkbox" class="nxc-checkbox" id="nxcCheck_${_nexusEscape(cb.id)}" ${cb.checked ? 'checked' : ''} onchange="this.closest('.nxc-check-label').classList.remove('nxc-required-warn')" />
            <span class="nxc-check-text">${_nexusEscape(cb.label)}</span>
          </label>`
        ).join('')}</div>` : ''}
        <div class="nxc-actions">
          <button class="nxc-btn nxc-cancel" id="nxcCancel">${_nexusEscape(cancelLabel)}</button>
          <button class="nxc-btn ${danger ? 'nxc-danger' : 'nxc-confirm'}" id="nxcConfirm">${_nexusEscape(confirmLabel)}</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    // Animate in
    requestAnimationFrame(() => overlay.classList.add('nxc-open'));

    function close(result) {
      overlay.classList.remove('nxc-open');
      overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
      resolve(result);
    }

    document.getElementById('nxcConfirm').addEventListener('click', () => {
      if (checkboxes && checkboxes.length) {
        // Block close if any required checkbox is unchecked — highlight and shake it
        const unmetRequired = checkboxes.filter(cb => {
          if (!cb.required) return false;
          const el = document.getElementById('nxcCheck_' + cb.id);
          return el && !el.checked;
        });
        if (unmetRequired.length) {
          unmetRequired.forEach(cb => {
            const label = document.querySelector(`label[for="nxcCheck_${cb.id}"], .nxc-check-label:has(#nxcCheck_${cb.id})`);
            if (!label) return;
            label.classList.remove('nxc-shake');           // reset so animation re-triggers
            void label.offsetWidth;                        // force reflow
            label.classList.add('nxc-required-warn', 'nxc-shake');
            label.addEventListener('animationend', () => label.classList.remove('nxc-shake'), { once: true });
          });
          return;  // do NOT close the dialog
        }
        const checks = {};
        checkboxes.forEach(cb => {
          const el = document.getElementById('nxcCheck_' + cb.id);
          checks[cb.id] = el ? el.checked : false;
        });
        close({ confirmed: true, checks });
      } else {
        close(true);
      }
    });
    document.getElementById('nxcCancel').addEventListener('click',  () => close(false));
    overlay.addEventListener('click', e => { if (e.target === overlay) close(false); });
    document.addEventListener('keydown', function handler(e) {
      if (e.key === 'Escape')  { close(false); document.removeEventListener('keydown', handler); }
      if (e.key === 'Enter')   { close(true);  document.removeEventListener('keydown', handler); }
    });

    // Focus confirm button
    setTimeout(() => document.getElementById('nxcConfirm')?.focus(), 50);
  });
}

// ══════════════════════════════════════════════════════════════
//  TERM MAPPINGS  — rename modules / labels campaign-wide
//  Loaded from Supabase nexus_settings table at startup.
//  Use t('partyRoster') anywhere in HTML/JS to get the current name.
// ══════════════════════════════════════════════════════════════

const TERM_DEFAULTS = {
  // Module names (shown in nav, cards, page titles)
  partyRoster:    'Party Roster',
  treasury:       'Treasury',
  lootTracker:    'Loot Tracker',
  sessionLog:     'Session Log',
  combat:         'Combat',
  dungeon:        'Dungeon',
  worldMap:       'World Map',
  bestiary:       'Bestiary',
  diceRoller:     'Dice Roller',
  // Generic labels used across modules
  member:         'Member',
  members:        'Members',
  currency:       'Currency',
  item:           'Item',
  items:          'Items',
  session:        'Session',
  creature:       'Creature',
  // Shared holder labels (display only — DB/logic still uses canonical strings)
  partyInventory: 'Party Inventory',
  partyVault:     'Party Vault',
  // Campaign identity
  campaignName:   'NEXUS',
  campaignSub:    'campaign system',
};

// Mutable working copy — gets overwritten when settings load
let TERMS = { ...TERM_DEFAULTS };

// Lookup helper — falls back to default, then the key itself
function t(key) {
  return TERMS[key] ?? TERM_DEFAULTS[key] ?? key;
}

// Load settings from Supabase (call once at page startup)
async function loadTerms() {
  try {
    const rows = await db.select('nexus_settings', { filter: 'key=eq.term_mappings' });
    if (rows && rows.length && rows[0].value) {
      const saved = typeof rows[0].value === 'string'
        ? JSON.parse(rows[0].value)
        : rows[0].value;
      TERMS = { ...TERM_DEFAULTS, ...saved };
    }
  } catch(e) {
    // Settings table may not exist yet — silently use defaults
    console.info('[NEXUS] Term settings not loaded, using defaults:', e.message);
  }
}

// Persist settings to Supabase
async function saveTerms(newTerms) {
  TERMS = { ...TERM_DEFAULTS, ...newTerms };
  await db.upsert('nexus_settings', { key: 'term_mappings', value: JSON.stringify(TERMS) });
}


// ══════════════════════════════════════════════════════════════
//  MODULE VISIBILITY SETTINGS
//  Stored in nexus_settings under key 'module_enabled'.
//  Controls which module pages are accessible to users.
//
//  Usage:
//    await loadModuleSettings();          // call once at page boot
//    isModuleEnabled('partyRoster')       // → true/false
//    enforceModuleGuard('partyRoster')    // redirects if disabled
// ══════════════════════════════════════════════════════════════

// Which modules can be toggled. Key matches TERMS key; href is the page file.
const MODULE_DEFS = [
  { key: 'partyRoster', label: 'Party Roster',  href: 'party-roster.html',  icon: '👥' },
  { key: 'treasury',    label: 'Treasury',       href: 'treasury.html',      icon: '💰' },
  { key: 'lootTracker', label: 'Loot Tracker',   href: 'loot-tracker.html',  icon: '⚔️' },
  { key: 'sessionLog',  label: 'Session Log',    href: 'session-log.html',   icon: '📋' },
  { key: 'combat',      label: 'Combat',         href: 'combat.html',        icon: '🗡️' },
  { key: 'dungeon',     label: 'Dungeon',        href: 'dungeon.html',       icon: '🌀' },
];

// Defaults — all enabled
const MODULE_ENABLED_DEFAULTS = {
  partyRoster: true,
  treasury:    true,
  lootTracker: true,
  sessionLog:  true,
  combat:      true,
  dungeon:     true,
};

// Mutable working copy
let MODULE_ENABLED = { ...MODULE_ENABLED_DEFAULTS };

// ══════════════════════════════════════════════════════════════
//  SITE-WIDE READ-ONLY LOCK
//  Stored in nexus_settings under key 'site_lock'.
//  When enabled, all data-mutating actions across every module
//  (not just Admin) require the admin password for the session.
//  Toggled from Admin → Site Access. Meant to be flipped on for
//  read-only viewing (e.g. sharing a link with players) and off
//  again once the system is ready for normal player use.
//
//  Usage:
//    await loadModuleSettings();   // loads this too, same call
//    isSiteLocked()                // → true/false
//    await nexusGate()             // call at the top of any
//                                   //   function that writes to
//                                   //   the DB; returns false (and
//                                   //   the caller should bail) if
//                                   //   the lock is on and the
//                                   //   password prompt is cancelled
// ══════════════════════════════════════════════════════════════
const SITE_LOCK_DEFAULTS = { enabled: false };
let SITE_LOCK = { ...SITE_LOCK_DEFAULTS };

// Load from Supabase — fetches module_enabled and site_lock together
async function loadModuleSettings() {
  await nexusAuthReady;
  try {
    const rows = await db.select('nexus_settings', { filter: 'key=in.(module_enabled,site_lock)' });
    const moduleRow = rows && rows.find(r => r.key === 'module_enabled');
    const lockRow   = rows && rows.find(r => r.key === 'site_lock');
    if (moduleRow && moduleRow.value) {
      const saved = typeof moduleRow.value === 'string' ? JSON.parse(moduleRow.value) : moduleRow.value;
      MODULE_ENABLED = { ...MODULE_ENABLED_DEFAULTS, ...saved };
    }
    if (lockRow && lockRow.value) {
      const saved = typeof lockRow.value === 'string' ? JSON.parse(lockRow.value) : lockRow.value;
      SITE_LOCK = { ...SITE_LOCK_DEFAULTS, ...saved };
    }
  } catch(e) {
    console.info('[NEXUS] Module settings not loaded, using defaults:', e.message);
  }
}

// Returns true if site-wide read-only mode is currently on
function isSiteLocked() {
  return !NEXUS_DEMO && SITE_LOCK.enabled === true;
}

// Persist to Supabase
async function saveSiteLock(enabled) {
  SITE_LOCK = { enabled: !!enabled };
  await db.upsert('nexus_settings', {
    key:   'site_lock',
    value: JSON.stringify(SITE_LOCK),
  });
}

// ══════════════════════════════════════════════════════════════
//  COMBAT TARGET
//  Stored in nexus_settings under key 'combat_target'. One AC and
//  one save bonus, set by the DM, that every character's Combat
//  sheet ranks its options against.
//  Defaults + validation live in nexus-utils.js (normalizeCombatTarget),
//  which loads after this file, so only call these at runtime.
// ══════════════════════════════════════════════════════════════
let COMBAT_TARGET = null;

async function loadCombatTarget() {
  let saved = {};
  try {
    const rows = await db.select('nexus_settings', { filter: 'key=eq.combat_target' });
    if (rows && rows.length && rows[0].value) {
      saved = typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value;
    }
  } catch(e) {
    console.info('[NEXUS] Combat target not loaded, using defaults:', e.message);
  }
  COMBAT_TARGET = normalizeCombatTarget(saved);
  return COMBAT_TARGET;
}

async function saveCombatTarget(target) {
  const next = normalizeCombatTarget(target);
  await db.upsert('nexus_settings', { key: 'combat_target', value: JSON.stringify(next) });
  COMBAT_TARGET = next;
  return next;
}

// Persist to Supabase
async function saveModuleSettings(settings) {
  MODULE_ENABLED = { ...MODULE_ENABLED_DEFAULTS, ...settings };
  await db.upsert('nexus_settings', {
    key:   'module_enabled',
    value: JSON.stringify(MODULE_ENABLED),
  });
}

// Returns true if a module is currently enabled
function isModuleEnabled(key) {
  // If the key is not in the map at all, default to enabled
  return MODULE_ENABLED[key] !== false;
}

// Call this at the top of each module page's boot sequence.
// If the module is disabled, replaces the page body with a
// "module disabled" screen and stops execution.
// Returns true if the module is enabled (caller should continue),
// false if it is disabled (caller should stop).
function enforceModuleGuard(moduleKey) {
  if (isModuleEnabled(moduleKey)) return true;
  // Replace body content with a friendly disabled screen
  document.body.innerHTML = `
    <style>
      body { background:#060809; color:#8b949e; font-family:'Share Tech Mono',monospace;
             display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; }
      .guard-box { text-align:center; max-width:400px; padding:2rem; }
      .guard-icon { font-size:2.5rem; margin-bottom:1rem; opacity:0.3; }
      .guard-title { font-family:'Orbitron',sans-serif; font-size:0.8rem; font-weight:700;
                     letter-spacing:0.2em; color:#4a5568; margin-bottom:0.8rem; }
      .guard-msg { font-size:0.7rem; line-height:1.7; color:#4a5568; margin-bottom:1.5rem; }
      .guard-link { display:inline-block; font-size:0.65rem; letter-spacing:0.12em;
                    color:#a78bfa; text-decoration:none; border:1px solid rgba(167,139,250,0.3);
                    padding:0.5rem 1.2rem; border-radius:3px;
                    transition:opacity 0.15s; }
      .guard-link:hover { opacity:0.7; }
    </style>
    <div class="guard-box">
      <div class="guard-icon">🔒</div>
      <div class="guard-title">Module Disabled</div>
      <div class="guard-msg">
        This module has been turned off by the campaign administrator.
        Contact your GM if you think this is an error.
      </div>
      <a class="guard-link" href="index.html">← Return to Dashboard</a>
    </div>`;
  return false;
}

// Apply module visibility to the current page's sidenav and (on index) module cards.
// Call after loadModuleSettings() on every page.
function applyModuleVisibility() {
  MODULE_DEFS.forEach(mod => {
    const enabled = isModuleEnabled(mod.key);

    // Sidenav links — hide entirely when disabled (no broken nav links)
    document.querySelectorAll(`.sidenav-link[href="${mod.href}"]`).forEach(el => {
      el.style.display = enabled ? '' : 'none';
    });

    // Dashboard module cards (index.html only)
    const card = document.querySelector(`.module-card[data-module="${mod.key}"]`);
    if (!card) return;

    const badge = card.querySelector('.card-status');
    const arrow = card.querySelector('.card-arrow');

    if (enabled) {
      // Restore to active state
      card.classList.remove('module-disabled');
      card.setAttribute('href', mod.href);
      if (badge) { badge.className = 'card-status status-live'; badge.textContent = 'LIVE'; }
      if (arrow) arrow.style.display = '';
    } else {
      // Show as inactive — visible but not clickable
      card.classList.add('module-disabled');
      card.removeAttribute('href');
      if (badge) { badge.className = 'card-status status-inactive'; badge.textContent = 'INACTIVE'; }
      if (arrow) arrow.style.display = 'none';
    }
  });
}

// Shows a persistent banner when site-wide read-only mode is on and this
// session hasn't entered the admin password yet. Safe to call on every
// page load, and again right after a successful password prompt to clear
// it immediately without a reload. No-op if the lock is off or already
// unlocked, or if the page has no #sidenav to anchor the banner to.
function applyReadOnlyBanner() {
  const existing = document.getElementById('nexusReadOnlyBanner');
  const access = nexusAccessNow();

  if (access.canEdit) {
    if (existing) existing.remove();
    return;
  }
  if (existing) return; // already showing

  const banner = document.createElement('div');
  banner.id = 'nexusReadOnlyBanner';
  banner.className = 'nexus-readonly-banner';
  if (access.mode === 'auth') {
    const email = nexusAuthEmail();
    banner.innerHTML = email
      ? `🔒 Viewing only. ${_nexusEscape(email)} isn't on this campaign's editor list.`
      : `🔒 Viewing only. <button type="button" class="nexus-banner-btn" onclick="nexusSignInDialog()">Sign in</button> to make changes.`;
  } else {
    banner.innerHTML = `🔒 Read-only mode — viewing only. Admin login required to make changes.`;
  }
  document.body.prepend(banner);
}

// showToast lives in nexus-utils.js, which a few tool pages don't load.
function _nexusNotice(msg) {
  if (typeof showToast === 'function') showToast(msg); else console.warn('[NEXUS]', msg);
}

// What the current visitor may do — see nexusAccess() in js/nexus-auth.js.
function nexusAccessNow() {
  return nexusAccess({
    demo:          NEXUS_DEMO,
    authInstalled: typeof NexusAuth !== 'undefined' && NexusAuth.installed,
    role:          typeof NexusAuth !== 'undefined' ? NexusAuth.role : null,
    siteLocked:    isSiteLocked(),
    adminFlag:     sessionStorage.getItem('nexus_admin') === '1',
  });
}

// ══════════════════════════════════════════════════════════════
//  SIGN-IN DIALOG + SIDENAV SLOT
//  nexusSignInDialog() asks for an email and sends a sign-in link that
//  comes back to the current page. renderNexusAuthSlot() fills the
//  sidenav footer (buildSidenav calls it); hidden until auth is installed.
// ══════════════════════════════════════════════════════════════
function nexusSignInDialog() {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'nxc-overlay';
    overlay.innerHTML = `
      <div class="nxc-dialog" role="dialog" aria-modal="true" aria-labelledby="nxsTitle">
        <div class="nxc-header">
          <span class="nxc-icon">✉</span>
          <span class="nxc-title" id="nxsTitle">Sign in</span>
        </div>
        <div class="nxc-message" id="_nxsMsg" style="margin-top:0.9rem">We'll email you a sign-in link. It brings you back to this page.</div>
        <div style="padding:0.6rem 1.3rem 0" id="_nxsForm">
          <input id="_nxsEmail" type="email" placeholder="you@example.com" autocomplete="email"
            style="width:100%;box-sizing:border-box;background:var(--bg);border:1px solid var(--border);
                   border-radius:3px;color:var(--text);font-family:'Share Tech Mono',monospace;
                   font-size:1rem;padding:0.45rem 0.7rem;outline:none" />
          <div id="_nxsErr" style="font-family:'Share Tech Mono',monospace;font-size:0.8rem;
                                   color:var(--red);min-height:1.2em;margin-top:0.35rem"></div>
        </div>
        <div class="nxc-actions">
          <button class="nxc-btn nxc-cancel"  id="_nxsCancel">Cancel</button>
          <button class="nxc-btn nxc-confirm" id="_nxsSend">Send link</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('nxc-open'));

    const input = overlay.querySelector('#_nxsEmail');
    const errEl = overlay.querySelector('#_nxsErr');
    const send  = overlay.querySelector('#_nxsSend');
    const cancel = overlay.querySelector('#_nxsCancel');

    function dismiss(sent) {
      overlay.classList.remove('nxc-open');
      overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
      resolve(sent);
    }

    async function attempt() {
      const email = input.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { errEl.textContent = 'Enter an email address.'; return; }
      send.disabled = true; errEl.textContent = '';
      try {
        await nexusSendSignInLink(email);
        overlay.querySelector('#_nxsMsg').textContent = `Check ${email} for a sign-in link. You can close this.`;
        overlay.querySelector('#_nxsForm').style.display = 'none';
        send.style.display = 'none';
        cancel.textContent = 'Close';
        cancel.onclick = () => dismiss(true);
      } catch (e) {
        errEl.textContent = e.message;
        send.disabled = false;
      }
    }

    cancel.addEventListener('click', () => dismiss(false));
    overlay.addEventListener('click', e => { if (e.target === overlay) dismiss(false); });
    send.addEventListener('click', attempt);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  attempt();
      if (e.key === 'Escape') dismiss(false);
    });
    setTimeout(() => input.focus(), 50);
  });
}

function renderNexusAuthSlot() {
  const slot = document.getElementById('nexusAuthSlot');
  if (!slot) return;
  const access = nexusAccessNow();
  if (access.mode !== 'auth') { slot.innerHTML = ''; return; }
  const email = nexusAuthEmail();
  if (!email) {
    slot.innerHTML = `<button type="button" class="sidenav-auth-btn" onclick="nexusSignInDialog()">Sign in</button>`;
    return;
  }
  const role = NexusAuth.role === 'gm' ? 'GM' : NexusAuth.role === 'player' ? 'Player' : 'Viewer';
  slot.innerHTML =
    `<div class="sidenav-auth-who" title="${_nexusEscape(email)}">${_nexusEscape(email)}</div>` +
    `<div class="sidenav-auth-row"><span class="sidenav-auth-role">${role}</span>` +
    `<button type="button" class="sidenav-auth-btn" onclick="nexusSignOut()">Sign out</button></div>`;
}


// ══════════════════════════════════════════════════════════════
//  BUTTON LOADING STATE  — shared across all modules
//
//  setLoading(btn, true)   — disables btn, shows spinner text
//  setLoading(btn, false)  — restores original text, re-enables
//
//  Usage:
//    const btn = document.getElementById('mySaveBtn');
//    setLoading(btn, true);
//    try { await doWork(); } finally { setLoading(btn, false); }
// ══════════════════════════════════════════════════════════════
function setLoading(btn, loading) {
  if (!btn) return;
  if (loading) {
    btn.dataset.origText = btn.innerHTML;
    btn.innerHTML = '<span class="btn-spinner"></span>' + (btn.dataset.loadingText || 'Processing…');
    btn.disabled = true;
    btn.classList.add('btn-loading');
  } else {
    btn.innerHTML = btn.dataset.origText || btn.innerHTML;
    btn.disabled = false;
    btn.classList.remove('btn-loading');
  }
}

// Disable/enable ALL action buttons inside a container (modal, panel)
// Useful for locking the whole modal while a request is in-flight
function setModalLoading(modalEl, loading) {
  if (!modalEl) return;
  modalEl.querySelectorAll('button').forEach(b => {
    if (loading) { b.disabled = true; b.classList.add('btn-modal-locked'); }
    else         { b.disabled = false; b.classList.remove('btn-modal-locked'); }
  });
}

// ══════════════════════════════════════════════════════════════
//  ADMIN AUTH WRAPPER
//  A Higher-Order Function that gates any async action behind
//  the admin password prompt. Decoupled from all specific assets.
//
//  Usage:
//    const safeDelete = requireAdmin(deletePartyMember);
//    safeDelete(memberId);          // prompts, then calls deletePartyMember(memberId)
//
//    Or inline (no intermediate variable needed):
//    onclick="requireAdmin(deleteCurrencyType)(currencyId)"
//
//  The hash is read at call-time from window.NEXUS_ADMIN_HASH so
//  each page only needs to set that one constant. If the session
//  is already authenticated (nexus_admin = '1') the prompt is
//  skipped entirely.
// ══════════════════════════════════════════════════════════════

async function _nexusSha256(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Shared password-prompt dialog. Resolves with the entered password on a
// correct match (also sets sessionStorage nexus_admin='1' and refreshes
// the read-only banner if present), or null if the user cancels.
// Used by both requireAdmin() and nexusGate() so there's one dialog,
// one hash check, and one unlock path for the whole site.
function _nexusPromptForAdminPassword() {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'nxc-overlay';
    overlay.innerHTML = `
      <div class="nxc-dialog" role="dialog" aria-modal="true">
        <div class="nxc-header">
          <span class="nxc-icon">🔒</span>
          <span class="nxc-title">Admin Required</span>
        </div>
        <div class="nxc-message" style="margin-top:0.9rem">Enter the admin password to continue.</div>
        <div style="padding:0.6rem 1.3rem 0">
          <input id="_nxaInput" type="password" placeholder="Password"
            style="width:100%;box-sizing:border-box;background:var(--bg);border:1px solid var(--border);
                   border-radius:3px;color:var(--text);font-family:'Share Tech Mono',monospace;
                   font-size:1rem;padding:0.45rem 0.7rem;outline:none" />
          <div id="_nxaErr" style="font-family:'Share Tech Mono',monospace;font-size:0.8rem;
                                   color:var(--red);min-height:1.2em;margin-top:0.35rem"></div>
        </div>
        <div class="nxc-actions">
          <button class="nxc-btn nxc-cancel"  id="_nxaCancel">Cancel</button>
          <button class="nxc-btn nxc-danger"   id="_nxaConfirm">Confirm</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('nxc-open'));

    const input   = overlay.querySelector('#_nxaInput');
    const errEl   = overlay.querySelector('#_nxaErr');
    const btnOk   = overlay.querySelector('#_nxaConfirm');
    const btnCancel = overlay.querySelector('#_nxaCancel');

    function dismiss(value) {
      overlay.classList.remove('nxc-open');
      overlay.addEventListener('transitionend', () => overlay.remove(), { once: true });
      resolve(value);
    }

    btnCancel.addEventListener('click', () => dismiss(null));
    overlay.addEventListener('click', e => { if (e.target === overlay) dismiss(null); });

    async function attempt() {
      const hash = await _nexusSha256(input.value);
      if (hash === (window.NEXUS_ADMIN_HASH || '')) {
        sessionStorage.setItem('nexus_admin', '1');
        if (typeof applyReadOnlyBanner === 'function') applyReadOnlyBanner();
        dismiss(input.value);
      } else {
        errEl.textContent = 'Incorrect password.';
        input.value = '';
        setTimeout(() => { errEl.textContent = ''; }, 2500);
        input.focus();
      }
    }

    btnOk.addEventListener('click', attempt);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  attempt();
      if (e.key === 'Escape') dismiss(null);
    });

    setTimeout(() => input.focus(), 50);
  });
}

function requireAdmin(fn) {
  return async function (...args) {
    await nexusAuthReady;
    const access = nexusAccessNow();
    if (access.mode === 'demo') return fn(...args);
    if (access.mode === 'auth') {
      if (access.isGm) return fn(...args);
      if (!nexusAuthEmail()) await nexusSignInDialog();
      else _nexusNotice('Only the GM can do that.');
      return;
    }
    // Legacy (supabase_auth.sql not run): skip prompt if already authenticated this session
    if (sessionStorage.getItem('nexus_admin') === '1') return fn(...args);
    const pw = await _nexusPromptForAdminPassword();
    if (pw === null) return;   // user cancelled — action aborted
    return fn(...args);
  };
}

// ══════════════════════════════════════════════════════════════
//  SITE LOCK GATE
//  Call at the very top of any function that writes to the DB:
//    async function saveThing() {
//      if (!(await nexusGate())) return;
//      ...
//    }
//  No-ops (returns true immediately) when site-wide read-only mode
//  is off, or when this session already has the admin password —
//  so normal editing is completely unaffected until the lock is on.
// ══════════════════════════════════════════════════════════════
async function nexusGate() {
  await nexusAuthReady;
  const access = nexusAccessNow();
  if (access.canEdit) return true;
  if (access.mode === 'auth') {
    // Signing in leaves the page via the emailed link, so this action stops here.
    if (!nexusAuthEmail()) await nexusSignInDialog();
    else _nexusNotice("You're signed in, but not on this campaign's editor list.");
    return false;
  }
  const pw = await _nexusPromptForAdminPassword();
  return pw !== null;
}

// ──────────────────────────────────────────────────────────────
//  EXAMPLE (do not call — for reference only)
//
//  async function deleteWidget(id) {
//    await db.delete('widgets', id);
//    widgets = widgets.filter(w => w.id !== id);
//    render();
//  }
//
//  // One-liner to protect it:
//  const safeDeleteWidget = requireAdmin(deleteWidget);
//
//  // Then call exactly like the original:
//  safeDeleteWidget(widgetId);
//
// ──────────────────────────────────────────────────────────────
