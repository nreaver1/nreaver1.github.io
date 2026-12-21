// ══════════════════════════════════════════════════════════════
//  js/nexus-utils.js  —  Pure utility functions shared across all
//  NEXUS modules. No DOM access, no Supabase, no side effects.
//
//  These functions are:
//    1. Included in every page via <script src="js/nexus-utils.js">
//    2. Exported via module.exports for the test suite (Node only)
//
//  If you add or change any function here, run the tests:
//    node --test nexus.test.js
// ══════════════════════════════════════════════════════════════


// ──────────────────────────────────────────────────────────────
//  GENERAL HELPERS
// ──────────────────────────────────────────────────────────────

/**
 * uid()
 * Generates a short random ID string prefixed with '_'.
 * Used everywhere a new record needs a client-side id before
 * it hits Supabase.
 * Example: '_k7fzx2q4m'
 */
function uid() {
  return '_' + Math.random().toString(36).slice(2, 11);
}

/**
 * fmt(n)
 * Formats a number with locale-appropriate thousand separators.
 * Example: fmt(1234567) → "1,234,567"
 */
function fmt(n) {
  return Number(n).toLocaleString();
}

/**
 * esc(s)
 * HTML-escapes a string so it can be safely injected into innerHTML
 * or used inside HTML attribute values without XSS risk.
 * Converts &, <, >, " and ' to their HTML entities.
 * NOT enough for inline JS: the browser decodes entities in onclick="…"
 * before running it, so f('${esc(name)}') still breaks on an apostrophe.
 * Put user text in a data-* attribute and read this.dataset.x instead.
 * Example: esc('<b>"bold"</b>') → '&lt;b&gt;&quot;bold&quot;&lt;/b&gt;'
 */
function esc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ──────────────────────────────────────────────────────────────
//  ROW GUARD — every row read from the database passes through
//  cleanDbRows (db.select in nexus-config.js and the live-sync
//  refresh), because pages put ids into onclick="f('${m.id}')",
//  element ids and CSS, and colours into style="". The UI only ever
//  writes uid()-style ids and picker colours; this keeps a row written
//  straight to the API from turning those spots into script.
// ──────────────────────────────────────────────────────────────

const SAFE_ID_RE    = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_COLOR_RE = /^(#[0-9a-f]{3,8}|var\(--[a-z0-9-]+\)|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\))$/i;

/** True for ids the pages can put in markup as-is: letters, digits, _ and -. */
function isSafeId(v) {
  return typeof v === 'string' && SAFE_ID_RE.test(v);
}

/** A hex / var(--x) / rgb() colour, or null for anything else. */
function safeCssColor(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return SAFE_COLOR_RE.test(s) ? s : null;
}

// Columns that hold another row's id
const ROW_REF_COLUMNS = ['member_id', 'loot_item_id', 'session_id', 'first_seen',
                         'dungeon_id', 'parent_id', 'current_room_id'];

/**
 * cleanDbRows(rows, table?) → rows
 * Drops rows whose `id` isn't a safe id, nulls unsafe colours and
 * id references. Rows without an `id` column (nexus_settings) pass.
 */
function cleanDbRows(rows, table = '') {
  if (!Array.isArray(rows)) return rows;
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if ('id' in row && !isSafeId(row.id)) {
      if (typeof console !== 'undefined') console.warn(`[NEXUS] Skipped a ${table || 'database'} row with an unsafe id.`);
      continue;
    }
    if ('color' in row && row.color != null) row.color = safeCssColor(row.color);
    for (const col of ROW_REF_COLUMNS) {
      if (row[col] != null && !isSafeId(row[col])) row[col] = null;
    }
    out.push(row);
  }
  return out;
}


// ──────────────────────────────────────────────────────────────
//  MEMBER IDENTITY — the colour, portrait and status a character
//  shows on the roster cards, reused by the combat sheet
// ──────────────────────────────────────────────────────────────

/** Fallback colours for members without one, by roster position. */
const MEMBER_COLORS = ['#0ef0d0','#f0a832','#3ce08a','#c07de8','#6a9fe8','#e03c3c','#ff7a50','#f0e050',
                       '#e050a0','#80b0ff','#60e890','#e8a050','#d4d4ff','#ff9060','#40d0c0'];

/** party_members.status → badge label + colour. */
const MEMBER_STATUS = {
  active:   { label: 'Active',  color: 'var(--green)' },
  retired:  { label: 'Retired', color: 'var(--amber)' },
  deceased: { label: 'KIA',     color: 'var(--red)' },
  missing:  { label: 'MIA',     color: 'var(--cyan)' },
};

/**
 * memberColor(member, idx)
 * The member's chosen colour, else the palette colour for their position
 * in the roster (members ordered by created_at, as the roster lists them).
 */
function memberColor(member, idx) {
  return (member && member.color) || MEMBER_COLORS[(idx || 0) % MEMBER_COLORS.length];
}

/** Up to two initials: 'Dr. Wurst' → 'DW', '' → '?'. */
function memberInitials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';
}

/**
 * PORTRAIT_BUCKET / portraitObjectPath(url, supabaseUrl)
 * Portraits live in the public Supabase Storage bucket "portraits"
 * (sql/supabase_storage.sql) and party_members.photo holds the public URL.
 * portraitObjectPath returns the object's path inside that bucket, or null
 * for anything else (a data: URL, a demo/img/ path, another site), so only
 * our own files are ever deleted.
 */
const PORTRAIT_BUCKET = 'portraits';
function portraitObjectPath(url, supabaseUrl) {
  const prefix = `${supabaseUrl}/storage/v1/object/public/${PORTRAIT_BUCKET}/`;
  if (typeof url !== 'string' || !supabaseUrl || !url.startsWith(prefix)) return null;
  const path = url.slice(prefix.length);
  return /^[A-Za-z0-9_-]{1,64}.(jpg|png|webp)$/.test(path) ? path : null;
}

/**
 * portraitFileName(memberId, nowMs)
 * A fresh object name per upload (member id + time), so a new portrait
 * never hides behind a cached copy of the old one.
 */
function portraitFileName(memberId, nowMs = Date.now()) {
  const id = String(memberId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'member';
  return `${id}-${Math.max(0, Math.floor(nowMs)).toString(36)}.jpg`;
}

/**
 * memberPortraitHtml(member)
 * Inner HTML for a .portrait-ring: the photo, or initials in the member's
 * colour (via the ring's --member-color).
 */
function memberPortraitHtml(member) {
  return member && member.photo
    ? `<img class="portrait-img" src="${esc(member.photo)}" alt="${esc(member.name)}" />`
    : `<div class="portrait-initials">${esc(memberInitials(member && member.name))}</div>`;
}


// ──────────────────────────────────────────────────────────────
//  D&D 5E MATH
// ──────────────────────────────────────────────────────────────

/**
 * abilityMod(score)
 * Computes the D&D 5e ability modifier from an ability score.
 * Formula: floor((score - 10) / 2)
 *
 * Score → Modifier reference:
 *   1  → -5    8  → -1    10 → +0    12 → +1
 *   14 → +2    16 → +3    18 → +4    20 → +5
 *
 * If score is falsy (undefined, null, 0) it defaults to 10 (+0).
 */
function abilityMod(score) {
  return Math.floor(((score || 10) - 10) / 2);
}

/**
 * modStr(n)
 * Formats a modifier number as a signed string for display.
 * Positive and zero values get an explicit '+' prefix.
 * Example: modStr(3) → "+3",  modStr(-1) → "-1",  modStr(0) → "+0"
 */
function modStr(n) {
  return n >= 0 ? `+${n}` : String(n);
}

/**
 * computeCheck(key, ability, member, net, profBonus)
 * Calculates a saving throw or skill check value for a party member.
 *
 * Steps:
 *   1. Start with the ability modifier for the relevant ability
 *   2. Add proficiency bonus if the member is proficient in this check
 *   3. Apply any item bonuses / penalties from the net effects map
 *
 * Parameters:
 *   key       — the check key, e.g. 'athletics', 'save_str'
 *   ability   — the governing ability, e.g. 'str', 'dex'
 *   member    — party member object { abilities: {str:N,...}, proficiencies: {...} }
 *   net       — item effects map from computeNetEffects()
 *   profBonus — the member's proficiency bonus (e.g. 2 at levels 1–4)
 */
function computeCheck(key, ability, member, net, profBonus) {
  // Ability items (+2 STR, Gauntlets of Ogre Power "STR 19") change the score first
  let base = abilityMod(effectiveStat(member.abilities?.[ability] || 10, net?.[ability]));
  if (member.proficiencies?.[key]) base += profBonus;
  const n = net[key];
  if (n) { base += (n.bonus || 0); base -= (n.penalty || 0); }
  return base;
}

/**
 * DAMAGE_TYPES
 * All 13 official D&D 5e damage types, used for the optional
 * damageType field on stat effects (primarily damage_rolls /
 * spell_damage effects). Exported so the loot tracker UI and
 * any other page can build selects from the same canonical list.
 */
const DAMAGE_TYPES = [
  'acid', 'bludgeoning', 'cold', 'fire', 'force',
  'lightning', 'necrotic', 'piercing', 'poison',
  'psychic', 'radiant', 'slashing', 'thunder',
];

/**
 * True for loot held by the whole party. The Loot Tracker's shared option
 * saves 'Party Inventory'; older rows and the demo use 'Party'.
 */
function isPartyHolder(holder) {
  const h = String(holder || '').toLowerCase().trim();
  return h === 'party' || h === 'party inventory';
}

/**
 * computeNetEffects(memberName, items)
 * Aggregates all stat effects from items held by a party member
 * (or tagged as 'Party') into a net effects map.
 *
 * Returns: { net, relevant }
 *   net — {
 *     statKey: {
 *       bonus:        number,   // total across ALL types (untyped + all damage types)
 *       penalty:      number,   // total across ALL types
 *       advantage:    number,   // count
 *       disadvantage: number,   // count
 *       sources:      array,
 *       byType: {              // only present when any bonus/penalty effect exists
 *         'acid':    { bonus: N, penalty: N },
 *         'fire':    { bonus: N, penalty: N },
 *         'untyped': { bonus: N, penalty: N },  // effects with no damageType
 *       }
 *     }
 *   }
 *   relevant — the filtered array of items that apply to this member
 *
 * Matching is case-insensitive. Party loot (isPartyHolder) applies to all members.
 * The top-level bonus/penalty totals always reflect the grand total so
 * existing code that reads net[stat].bonus continues to work unchanged.
 *
 * opts.excludeWeaponAttackFx — skip attack_rolls / damage_rolls effects on
 *   weapon-type items (isWeaponItem). A +1 longsword's bonus belongs to
 *   attacks made with that sword, not to the holder's bow; the Combat sheet
 *   adds it back per option via combatContext(). Default false.
 */
function computeNetEffects(memberName, items, opts = {}) {
  const relevant = items.filter(it => itemAffectsMember(it.holder, memberName));

  const net = {};
  for (const item of relevant) {
    const weaponOnly = opts.excludeWeaponAttackFx && isWeaponItem(item);
    for (const fx of (item.statEffects || [])) {
      if (!fx.stat) continue;
      if (weaponOnly && WEAPON_SCOPED_STATS.includes(fx.stat)) continue;
      if (!net[fx.stat]) net[fx.stat] = { bonus: 0, penalty: 0, advantage: 0, disadvantage: 0, sources: [] };

      // ── Top-level totals (unchanged behaviour) ──
      if (fx.type === 'bonus')        net[fx.stat].bonus       += (fx.value || 0);
      if (fx.type === 'penalty')      net[fx.stat].penalty     += (fx.value || 0);
      if (fx.type === 'advantage')    net[fx.stat].advantage++;
      if (fx.type === 'disadvantage') net[fx.stat].disadvantage++;
      // "Set to" (flat stat): the highest set value wins
      if (fx.type === 'set' && Number.isFinite(fx.value)) {
        net[fx.stat].set = Math.max(net[fx.stat].set ?? -Infinity, fx.value);
      }
      net[fx.stat].sources.push({ itemName: item.name, itemRarity: item.rarity, fx });

      // ── Per-damage-type breakdown (new) ──
      // Track bonus/penalty in byType buckets keyed by damageType (or 'untyped').
      // byType is always built for bonus/penalty effects so the display layer
      // can show typed breakdowns when relevant.
      if (fx.type === 'bonus' || fx.type === 'penalty') {
        if (!net[fx.stat].byType) net[fx.stat].byType = {};
        const bucket = fx.damageType
          ? fx.damageType.toLowerCase()
          : 'untyped';
        if (!net[fx.stat].byType[bucket]) {
          net[fx.stat].byType[bucket] = { bonus: 0, penalty: 0 };
        }
        if (fx.type === 'bonus')   net[fx.stat].byType[bucket].bonus   += (fx.value || 0);
        if (fx.type === 'penalty') net[fx.stat].byType[bucket].penalty += (fx.value || 0);
      }
    }
  }
  return { net, relevant };
}


// ──────────────────────────────────────────────────────────────
//  COMBAT MATH  (2014 5e)
//  Powers the Combat reference sheet: per-option to-hit / DC /
//  damage, expected damage vs the DM's target, and the ranking.
// ──────────────────────────────────────────────────────────────

const COMBAT_ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/**
 * parseDice(str)
 * Parses a damage expression like '2d6+1d4+3', 'd8', '1d8 - 1' or '5'.
 * Returns { dice: [{n, s}], flat } or null for empty/invalid input.
 * Negative dice, d0 and absurd sizes (>100) are rejected.
 */
function parseDice(str) {
  const s = String(str == null ? '' : str).replace(/\s+/g, '').toLowerCase();
  if (!s || !/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(s)) return null;
  const dice = [];
  let flat = 0;
  for (const [, sign, term] of s.matchAll(/([+-]?)(\d*d\d+|\d+)/g)) {
    if (term.includes('d')) {
      const [nRaw, sRaw] = term.split('d');
      const n = nRaw === '' ? 1 : parseInt(nRaw, 10);
      const sides = parseInt(sRaw, 10);
      if (sign === '-' || n < 1 || n > 100 || sides < 1 || sides > 100) return null;
      dice.push({ n, s: sides });
    } else {
      flat += (sign === '-' ? -1 : 1) * parseInt(term, 10);
    }
  }
  return { dice, flat };
}

/**
 * diceAvg(parsed)
 * Average of a parsed expression: n·(s+1)/2 per die group, plus flat.
 * Example: diceAvg(parseDice('2d6+3')) → 10
 */
function diceAvg(parsed) {
  if (!parsed) return 0;
  return parsed.dice.reduce((t, d) => t + d.n * (d.s + 1) / 2, 0) + (parsed.flat || 0);
}

/**
 * formatDice(parsed)
 * Turns a parsed expression back into text: { dice:[{n:2,s:6}], flat:3 } → '2d6+3'.
 */
function formatDice(parsed) {
  if (!parsed) return '';
  const text = parsed.dice.map(d => `${d.n}d${d.s}`).join('+');
  const flat = parsed.flat || 0;
  if (!text) return String(flat);
  if (!flat) return text;
  return text + (flat > 0 ? `+${flat}` : String(flat));
}

/**
 * profFromLevel(level)
 * PHB proficiency bonus: +2 at 1–4, +3 at 5–8, +4 at 9–12, +5 at 13–16, +6 at 17+.
 * Missing/invalid level → +2.
 */
function profFromLevel(level) {
  const lvl = parseInt(level, 10);
  if (!lvl || lvl < 1) return 2;
  return Math.min(6, 2 + Math.floor((lvl - 1) / 4));
}

/**
 * cantripTier(level)
 * Cantrip damage-dice multiplier: ×1 below 5, ×2 at 5, ×3 at 11, ×4 at 17.
 */
function cantripTier(level) {
  const lvl = parseInt(level, 10) || 1;
  if (lvl >= 17) return 4;
  if (lvl >= 11) return 3;
  if (lvl >= 5)  return 2;
  return 1;
}

/**
 * hitChance(attackBonus, ac, roll)
 * Chance that d20 + attackBonus ≥ AC. Clamped to 5–95% because a
 * natural 1 always misses and a natural 20 always hits.
 * roll 'adv' rolls two d20s and keeps the higher (1 − miss²),
 * 'dis' keeps the lower (hit²); anything else is a normal roll.
 */
function hitChance(attackBonus, ac, roll) {
  const p = Math.min(0.95, Math.max(0.05, (21 - ((ac || 0) - (attackBonus || 0))) / 20));
  if (roll === 'adv') return 1 - (1 - p) * (1 - p);
  if (roll === 'dis') return p * p;
  return p;
}

/**
 * critChance(roll)
 * Chance of a natural 20: 5%, 9.75% with advantage, 0.25% with disadvantage.
 */
function critChance(roll) {
  return hitChance(0, 40, roll);
}

/**
 * normalizeRollMode(mode)
 * 'adv' | 'dis' | 'normal' (the fallback for anything else).
 */
const ROLL_MODES = ['adv', 'normal', 'dis'];
function normalizeRollMode(mode) {
  return mode === 'adv' || mode === 'dis' ? mode : 'normal';
}

/**
 * saveFailChance(dc, saveBonus)
 * Chance that d20 + saveBonus < DC. Clamped to 0–100%: in 2014 rules a
 * natural 1/20 does NOT auto-fail/succeed a saving throw.
 */
function saveFailChance(dc, saveBonus) {
  const p = ((dc || 0) - 1 - (saveBonus || 0)) / 20;
  return Math.min(1, Math.max(0, p));
}

// Net bonus − penalty for one stat key, or 0.
function _netVal(net, key) {
  const n = net && net[key];
  return n ? (n.bonus || 0) - (n.penalty || 0) : 0;
}

/**
 * effectiveProf(member, net)
 * Proficiency bonus used for combat: the higher of the stored `prof`
 * and the level table (the column defaults to 2 and is often never
 * updated), plus any prof_bonus item effects.
 */
function effectiveProf(member, net) {
  const base = Math.max(parseInt(member?.prof, 10) || 0, profFromLevel(member?.level));
  return base + _netVal(net, 'prof_bonus');
}

/**
 * effectiveAbilityMod(member, net, ability)
 * Ability modifier after item bonuses/penalties to the score itself.
 */
function effectiveAbilityMod(member, net, ability) {
  return abilityMod(effectiveStat(member?.abilities?.[ability] || 10, net?.[ability]));
}

/**
 * SETTABLE_STATS / effectiveStat(base, n)
 * A "set" effect (flat stat, e.g. Gauntlets of Ogre Power: STR 19) makes
 * the stat AT LEAST that value, as in 5e: it does nothing if the score is
 * already higher. Bonuses/penalties apply to the base first:
 *   effectiveStat = max(base + bonus − penalty, set)
 * n is one entry of the computeNetEffects() map (or undefined).
 */
const SETTABLE_STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha', 'ac', 'speed'];

function effectiveStat(base, n) {
  const withBonus = (base || 0) + (n ? (n.bonus || 0) - (n.penalty || 0) : 0);
  return n && Number.isFinite(n.set) ? Math.max(withBonus, n.set) : withBonus;
}

/**
 * fxNeedsValue(type)
 * Effect types that carry a number: +bonus, −penalty and "set to".
 */
function fxNeedsValue(type) {
  return type === 'bonus' || type === 'penalty' || type === 'set';
}

/**
 * DAMAGE_FX_STATS
 * Stats whose bonus/penalty effects can name a damage type (e.g. +1d4 fire).
 */
const DAMAGE_FX_STATS = new Set(['damage_rolls', 'spell_damage', 'attack_rolls']);

/**
 * collectStatEffects(pending)
 * Turns the rows of an item-effect editor (Loot Tracker + roster) into the
 * stat_effects JSON that is saved. Deleted rows (null) and rows with no stat
 * are dropped; only numeric types keep a value; damageType is kept only for
 * a bonus/penalty on a DAMAGE_FX_STATS stat.
 */
function collectStatEffects(pending) {
  return (pending || []).filter(f => f && f.stat).map(f => {
    const type = f.type || 'bonus';
    const fx = { stat: f.stat, type, value: fxNeedsValue(type) ? (f.value || 0) : null };
    if (f.damageType && DAMAGE_FX_STATS.has(f.stat) && (type === 'bonus' || type === 'penalty')) {
      fx.damageType = f.damageType;
    }
    return fx;
  });
}

/**
 * itemAffectsMember(holder, memberName)
 * True when an item held by `holder` applies its effects to this member:
 * the member holds it (case and spacing ignored) or the party does.
 */
function itemAffectsMember(holder, memberName) {
  const h = String(holder || '').toLowerCase().trim();
  return isPartyHolder(h) || (h !== '' && h === String(memberName || '').toLowerCase().trim());
}

/**
 * syncFxSetOption(typeSelect, stat, pending, valueInputId)
 * Item effect editors (Loot Tracker + roster): "Set to" only makes sense
 * for SETTABLE_STATS. Disables that option for other stats and, if it was
 * chosen, falls back to +Bonus. DOM helper — no-op without a select.
 */
function syncFxSetOption(typeSelect, stat, pending, valueInputId) {
  if (!typeSelect) return;
  const opt = typeSelect.querySelector('option[value="set"]');
  const allowed = SETTABLE_STATS.includes(stat);
  if (opt) opt.disabled = !allowed;
  if (!allowed && typeSelect.value === 'set') {
    typeSelect.value = 'bonus';
    if (pending) pending.type = 'bonus';
    const inp = valueInputId && document.getElementById(valueInputId);
    if (inp) inp.style.display = 'block';
  }
}

/**
 * isAtWill(option)
 * Weapons and cantrips can be used every turn; leveled spells and
 * features are assumed to cost a slot or a use.
 */
function isAtWill(option) {
  return option?.kind === 'weapon' || option?.spell_level === 0;
}

/**
 * isSpendable(option)
 * Leveled spells and features cost a slot or a use, so the Combat page
 * lets you mark them spent until a long rest. Weapons and cantrips don't.
 */
function isSpendable(option) {
  return !!option && !isAtWill(option);
}

/**
 * isPrepared(option)
 * Only leveled spells can be unprepared. Weapons, features and cantrips
 * always count; a leveled spell counts unless prepared is explicitly false.
 */
function isPrepared(option) {
  if (option?.kind !== 'spell' || option.spell_level === 0 || option.spell_level == null) return true;
  return option.prepared !== false;
}

/**
 * combatBreakdown(option, ctx)
 * Works out every number on a combat option, with the parts that make
 * it up so the UI can explain "+7 = STR +4, Prof +3".
 *
 * option — a combat_options row: { kind, action, resolve, ability, dice,
 *          extra_dice, add_mod, spell_level, scales, half_on_save }
 * ctx    — { member, net } where net comes from computeNetEffects()
 *
 * ability 'spell' uses the member's stored Spell Atk / Spell DC
 * (combat.spellatk / combat.spelldc) plus spell_attack / spell_dc /
 * spell_damage item effects. Any other ability uses mod + prof plus
 * attack_rolls / damage_rolls effects. Spells never add an ability mod
 * to damage automatically; put the flat bonus in the dice ('1d10+4').
 *
 * Returns {
 *   toHit:  { total, parts:[{label, value}] } | null   (resolve 'attack')
 *   dc:     { total, parts }                  | null   (resolve 'save')
 *   damage: { dice, extra, diceText, perHit, diceOnly, parts } | null
 *   attacks: number   (Extra Attack multiplier; weapons on the Action only)
 * }
 */
function combatBreakdown(option, ctx) {
  const member = ctx?.member || {};
  const net    = ctx?.net || {};
  const weapon = ctx?.weapon || null;   // { name, attack, damage } from the linked loot weapon
  const prof   = effectiveProf(member, net);
  const cs     = member.combat || {};
  const isSpellAbility = option.ability === 'spell';
  const ab     = COMBAT_ABILITIES.includes(option.ability) ? option.ability : null;
  const mod    = ab ? effectiveAbilityMod(member, net, ab) : 0;
  const AB     = ab ? ab.toUpperCase() : '';

  let toHit = null;
  if (option.resolve === 'attack') {
    const parts = [];
    if (isSpellAbility) {
      parts.push({ label: 'Spell Atk', value: parseInt(cs.spellatk, 10) || 0 });
      const fx = _netVal(net, 'spell_attack');
      if (fx) parts.push({ label: 'Items', value: fx });
    } else {
      parts.push({ label: AB || 'Ability', value: mod });
      parts.push({ label: 'Prof', value: prof });
      if (weapon?.attack) parts.push({ label: weapon.name, value: weapon.attack });
      const fx = _netVal(net, 'attack_rolls');
      if (fx) parts.push({ label: 'Items', value: fx });
    }
    // missing: a spell attack with no Spell Atk entered on the roster
    const missing = isSpellAbility && (cs.spellatk == null || cs.spellatk === '');
    toHit = { total: parts.reduce((t, p) => t + p.value, 0), parts, missing };
  }

  let dc = null;
  if (option.resolve === 'save') {
    const parts = [];
    if (isSpellAbility) {
      parts.push({ label: 'Spell DC', value: parseInt(cs.spelldc, 10) || 0 });
      const fx = _netVal(net, 'spell_dc');
      if (fx) parts.push({ label: 'Items', value: fx });
    } else {
      parts.push({ label: 'Base', value: 8 });
      parts.push({ label: 'Prof', value: prof });
      parts.push({ label: AB || 'Ability', value: mod });
    }
    // missing: a spell save with no Spell DC entered on the roster
    const missing = isSpellAbility && !parseInt(cs.spelldc, 10);
    dc = { total: parts.reduce((t, p) => t + p.value, 0), parts, missing };
  }

  let damage = null;
  const main = parseDice(option.dice);
  if (main) {
    if (option.spell_level === 0 && option.scales) {
      const tier = cantripTier(member.level);
      main.dice = main.dice.map(d => ({ n: d.n * tier, s: d.s }));
    }
    const extra = parseDice(option.extra_dice);
    const parts = [{ label: formatDice(main), value: diceAvg(main) }];
    if (extra) parts.push({ label: formatDice(extra), value: diceAvg(extra) });
    if (!isSpellAbility && ab && option.add_mod !== false) parts.push({ label: AB, value: mod });
    if (!isSpellAbility && weapon?.damage) parts.push({ label: weapon.name, value: weapon.damage });
    // Weapon-based spells (Booming Blade on STR) take weapon damage bonuses.
    const fx = _netVal(net, isSpellAbility ? 'spell_damage' : 'damage_rolls');
    if (fx) parts.push({ label: 'Items', value: fx });

    const perHit   = Math.max(0, parts.reduce((t, p) => t + p.value, 0));
    const diceOnly = diceAvg({ dice: main.dice, flat: 0 }) + (extra ? diceAvg({ dice: extra.dice, flat: 0 }) : 0);
    const diceText = [formatDice(main), extra ? formatDice(extra) : ''].filter(Boolean).join(' + ');
    damage = { dice: main, extra, diceText, perHit, diceOnly, parts };
  }

  const attacks = option.kind === 'weapon' && option.action === 'action'
    ? Math.max(1, parseInt(cs.attacks, 10) || 1)
    : 1;

  return { toHit, dc, damage, attacks };
}

/**
 * expectedDamage(option, ctx)
 * Average damage per use against ctx.target = { ac, save, roll? }.
 *   attack: hit% × perHit + crit% × dice-only avg (crits double dice);
 *           target.roll 'adv'/'dis' changes both (hitChance, critChance)
 *   save:   fail% × perHit + success% × (half_on_save ? perHit/2 : 0)
 *   auto:   perHit
 * Multiplied by the Extra Attack count for weapons on the Action.
 * Options with no damage or resolve 'none' return 0.
 */
function expectedDamage(option, ctx, breakdown) {
  const b = breakdown || combatBreakdown(option, ctx);
  if (!b.damage) return 0;
  const target = ctx?.target || {};
  const { perHit, diceOnly } = b.damage;
  let per = 0;
  if (option.resolve === 'attack' && b.toHit) {
    per = hitChance(b.toHit.total, target.ac, target.roll) * perHit + critChance(target.roll) * diceOnly;
  } else if (option.resolve === 'save' && b.dc) {
    const fail = saveFailChance(b.dc.total, target.save);
    per = fail * perHit + (1 - fail) * (option.half_on_save ? perHit / 2 : 0);
  } else if (option.resolve === 'auto') {
    per = perHit;
  }
  return per * b.attacks;
}

/**
 * validateCombatOption(row)
 * Checks a combat_options row before it is saved. Returns an error
 * message string, or null when the row is fine. Options without dice
 * are allowed (Hold Person, Shield); they just never rank.
 */
const COMBAT_KINDS    = ['weapon', 'spell', 'feature'];
const COMBAT_ACTIONS  = ['action', 'bonus', 'reaction'];
const COMBAT_RESOLVES = ['attack', 'save', 'auto', 'none'];

/**
 * combatKind(option)
 * The option's kind if it is a known one, else 'weapon'. Safe to use in a
 * CSS class name (kind colour coding: weapon / spell / feature).
 */
function combatKind(option) {
  return COMBAT_KINDS.includes(option?.kind) ? option.kind : 'weapon';
}

function validateCombatOption(row) {
  if (!row || !String(row.name || '').trim()) return 'Name is required.';
  if (String(row.name).length > 80) return 'Name is too long (80 characters max).';
  if (!COMBAT_KINDS.includes(row.kind)) return 'Pick weapon, spell or feature.';
  if (!COMBAT_ACTIONS.includes(row.action)) return 'Pick action, bonus action or reaction.';
  if (!COMBAT_RESOLVES.includes(row.resolve)) return 'Pick how it resolves.';
  if (row.ability !== 'spell' && !COMBAT_ABILITIES.includes(row.ability)) return 'Pick an ability.';
  if (row.dice && !parseDice(row.dice)) return `Damage "${row.dice}" isn't a dice expression like 2d6+3.`;
  if (row.extra_dice && !parseDice(row.extra_dice)) return `Extra damage "${row.extra_dice}" isn't a dice expression like 1d8.`;
  if (row.extra_dice && !row.dice) return 'Add the main damage dice before extra damage.';
  if (row.spell_level != null && !(Number.isInteger(row.spell_level) && row.spell_level >= 0 && row.spell_level <= 9)) {
    return 'Spell level must be cantrip or 1–9.';
  }
  return null;
}

/**
 * weaponBonus(item)
 * The attack/damage bonus a weapon item gives to attacks made with it:
 * { name, attack, damage }, each bonus − penalty over its
 * attack_rolls / damage_rolls effects.
 */
const WEAPON_SCOPED_STATS = ['attack_rolls', 'damage_rolls'];

function weaponBonus(item) {
  const sum = stat => (item?.statEffects || [])
    .filter(fx => fx.stat === stat)
    .reduce((t, fx) => t + (fx.type === 'bonus' ? (fx.value || 0) : fx.type === 'penalty' ? -(fx.value || 0) : 0), 0);
  return { name: item?.name || 'Weapon', attack: sum('attack_rolls'), damage: sum('damage_rolls') };
}

/**
 * combatContext(member, items, option, target)
 * Everything combatBreakdown / expectedDamage / rankCombatOptions need for
 * one option: net effects WITHOUT weapon-item attack/damage bonuses, plus
 * the bonus of the weapon the option is linked to (loot_item_id), but only
 * while this member or the Party holds it. Items use the computeNetEffects
 * shape ({ id, name, type, holder, statEffects }).
 */
function combatContext(member, items, option, target) {
  const { net, relevant } = computeNetEffects(member?.name, items || [], { excludeWeaponAttackFx: true });
  const linked = option?.loot_item_id ? relevant.find(it => it.id === option.loot_item_id) : null;
  const weapon = linked && isWeaponItem(linked) ? weaponBonus(linked) : null;
  return { member, net, weapon, target };
}

/**
 * isWeaponItem(item)
 * True for loot items whose type is a weapon ('Melee Weapon',
 * 'Ranged Weapon', 'Thrown Weapon', 'Other Weapon', legacy 'Weapon')
 * or 'Ammunition'. Their attack/damage effects belong to the weapon
 * itself, not to every attack the holder makes.
 */
function isWeaponItem(item) {
  return /weapon|ammunition/i.test(item?.type || '');
}

/**
 * COMBAT_TARGET_DEFAULTS / normalizeCombatTarget(target)
 * The DM's single target (nexus_settings 'combat_target'). Coerces
 * AC to 1–40 and the save bonus to −5..+20, whole numbers, falling
 * back to the defaults for anything missing or non-numeric.
 */
const COMBAT_TARGET_DEFAULTS = { ac: 15, save: 2 };

function normalizeCombatTarget(target) {
  const ac   = parseInt(target?.ac, 10);
  const save = parseInt(target?.save, 10);
  return {
    ac:   Number.isFinite(ac)   ? Math.min(40, Math.max(1, ac))    : COMBAT_TARGET_DEFAULTS.ac,
    save: Number.isFinite(save) ? Math.min(20, Math.max(-5, save)) : COMBAT_TARGET_DEFAULTS.save,
  };
}

/**
 * rankCombatOptions(options, ctx)
 * Scores every damaging option and sorts best-first (ties by name).
 * ctx is either one shared context or a function option → context
 * (so each option can carry its own linked-weapon bonus).
 * Unprepared leveled spells are left out (isPrepared), and so are
 * options whose id is in opts.spent (a Set or array of used-up
 * spells/features; at-will options can't be spent, see isSpendable).
 * Returns {
 *   ranked:     [{ option, breakdown, expected }]   damaging options only
 *   top:        first 3 of ranked
 *   bestAtWill: best weapon/cantrip, only when none is in top; else null
 * }
 */
function rankCombatOptions(options, ctx, opts) {
  const spent = new Set(opts?.spent || []);
  const ranked = (options || [])
    .filter(o => o && o.resolve && o.resolve !== 'none' && isPrepared(o))
    .filter(o => !(isSpendable(o) && spent.has(o.id)))
    .map(option => {
      const c = typeof ctx === 'function' ? ctx(option) : ctx;
      const breakdown = combatBreakdown(option, c);
      return { option, breakdown, expected: expectedDamage(option, c, breakdown) };
    })
    .filter(r => r.breakdown.damage && r.expected > 0)
    .sort((a, b) => (b.expected - a.expected) || String(a.option.name || '').localeCompare(String(b.option.name || '')));
  const top = ranked.slice(0, 3);
  const bestAtWill = top.some(r => isAtWill(r.option))
    ? null
    : (ranked.find(r => isAtWill(r.option)) || null);
  return { ranked, top, bestAtWill };
}


// ──────────────────────────────────────────────────────────────
//  TREASURY MATH
// ──────────────────────────────────────────────────────────────

/**
 * recalcVaultFromLedger(ledger)
 * Pure version of recalcVault() — takes a ledger array and returns
 * a fresh vault object without touching any global state.
 *
 * Each transaction contributes:
 *   type === 'gain'  → positive amounts added to vault
 *   type === 'spend' → amounts subtracted from vault
 *
 * Vault values can go negative (debt is allowed).
 *
 * Returns: { currencyId: number, ... }
 */
function recalcVaultFromLedger(ledger) {
  const vault = {};
  for (const tx of ledger) {
    const sign = tx.type === 'spend' ? -1 : 1;
    for (const [cid, amt] of Object.entries(tx.coins || {})) {
      vault[cid] = (vault[cid] || 0) + sign * (amt || 0);
    }
  }
  return vault;
}

/**
 * calcSplitShares(coins, n)
 * Given an amount of currency to distribute and a recipient count,
 * calculates the integer per-share amount and remainder for each currency.
 *
 * Uses Math.trunc (truncates toward zero) so negative splits work
 * correctly — debt shares are negative, and remainder matches sign.
 *
 * The invariant that MUST always hold:
 *   perShare[cid] * n + remainder[cid] === coins[cid]
 *
 * Parameters:
 *   coins — { currencyId: amount, ... }
 *   n     — number of recipients (must be >= 1)
 *
 * Returns: { perShare: { cid: number }, remainder: { cid: number } }
 */
function calcSplitShares(coins, n) {
  const perShare  = {};
  const remainder = {};
  for (const [cid, amt] of Object.entries(coins)) {
    perShare[cid]  = Math.trunc(amt / n);
    remainder[cid] = amt - perShare[cid] * n;
  }
  return { perShare, remainder };
}

/**
 * getMemberNetWorth(memberName, memberVaults, currencies)
 * Pure version of getMemberNetWorth() — calculates the total value
 * of a party member's holdings converted to base currency units.
 *
 * Each currency's amount is multiplied by its exchange rate to get
 * a comparable base-currency value, then all are summed.
 *
 * Returns null if no currency has a rate set (can't convert).
 * Returns a number (possibly negative for indebted members) otherwise.
 *
 * Parameters:
 *   memberName    — string
 *   memberVaults  — { memberName: { currencyId: amount } }
 *   currencies    — array of { id, rate } objects
 */
function getMemberNetWorth(memberName, memberVaults, currencies) {
  const v = memberVaults[memberName] || {};
  let total = 0;
  let hasRate = false;
  for (const cur of currencies) {
    const amt = v[cur.id] || 0;
    if (cur.rate != null) { total += amt * cur.rate; hasRate = true; }
  }
  return hasRate ? total : null;
}


// ──────────────────────────────────────────────────────────────
//  LOOT TRACKER
// ──────────────────────────────────────────────────────────────

/**
 * LOOT_GROUP_EMOJI
 * Maps loot category names to their display emoji.
 * Used in table rows, filter dropdowns, and optgroup labels.
 */
const LOOT_GROUP_EMOJI = {
  'Weapon':            '⚔️',
  'Armor & Shield':    '🛡️',
  'Potion':            '🧪',
  'Scroll':            '📜',
  'Wand, Staff & Rod': '🪄',
  'Worn / Carried':    '💍',
  'Adventuring Gear':  '🎒',
  'Other':             '✨',
};

/**
 * lootTypeEmoji(type)
 * Returns the emoji for a given item type string by substring-matching
 * against known category keywords (case-insensitive).
 * Falls back to the 'Other' emoji if no keywords match.
 *
 * Examples:
 *   lootTypeEmoji('Melee Weapon')  → '⚔️'
 *   lootTypeEmoji('Light Armor')   → '🛡️'
 *   lootTypeEmoji('Healing Potion')→ '🧪'
 *   lootTypeEmoji(null)            → '✨'
 *   lootTypeEmoji('Weird Thing')   → '✨'
 */
function lootTypeEmoji(type) {
  if (!type) return LOOT_GROUP_EMOJI['Other'];
  const t = type.toLowerCase();
  if (t.includes('weapon') || t.includes('melee') || t.includes('ranged') ||
      t.includes('thrown') || t.includes('ammunition'))          return LOOT_GROUP_EMOJI['Weapon'];
  if (t.includes('armor') || t.includes('armour') || t.includes('shield') ||
      t.includes('light armor') || t.includes('medium armor') ||
      t.includes('heavy armor'))                                  return LOOT_GROUP_EMOJI['Armor & Shield'];
  if (t.includes('potion'))                                       return LOOT_GROUP_EMOJI['Potion'];
  if (t.includes('scroll'))                                       return LOOT_GROUP_EMOJI['Scroll'];
  if (t.includes('wand') || t.includes('staff') || t.includes('rod')) return LOOT_GROUP_EMOJI['Wand, Staff & Rod'];
  if (t.includes('bag') || t.includes('container') || t.includes('instrument') ||
      t.includes('tool') || t.includes('vehicle') || t.includes('gear'))
                                                                  return LOOT_GROUP_EMOJI['Adventuring Gear'];
  if (t.includes('ring') || t.includes('cloak') || t.includes('boots') ||
      t.includes('gloves') || t.includes('helm') || t.includes('amulet') ||
      t.includes('belt') || t.includes('bracers') || t.includes('wondrous') ||
      t.includes('worn') || t.includes('carried'))               return LOOT_GROUP_EMOJI['Worn / Carried'];
  return LOOT_GROUP_EMOJI['Other'];
}


// ──────────────────────────────────────────────────────────────
//  SESSION LOG
// ──────────────────────────────────────────────────────────────

/**
 * slugify(name)
 * Converts a display name into a URL/citation-safe slug.
 *
 * Steps:
 *   1. Lowercase
 *   2. Replace any run of non-alphanumeric characters with a single hyphen
 *   3. Strip leading/trailing hyphens
 *
 * Used to auto-generate the ^citation key for new NPCs.
 *
 * Examples:
 *   slugify('Captain Draegar')  → 'captain-draegar'
 *   slugify("Lord Kael'thas")   → 'lord-kael-thas'
 *   slugify('  Baba Yaga  ')    → 'baba-yaga'
 *   slugify('')                 → ''
 */
function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ──────────────────────────────────────────────────────────────
//  CITATIONS  (^npc-slug in any notes box, on every page)
//  The DOM side (NPC loading, ^ autocomplete) is js/nexus-cite.js.
// ──────────────────────────────────────────────────────────────

// Disposition → chip accent colour (matches the session log's disp badges)
const DISP_CHIP_COLOR = {
  allied:   'rgba(14,240,208,0.85)',   // cyan
  friendly: 'rgba(60,224,138,0.85)',   // green
  neutral:  'rgba(212,134,10,0.85)',   // amber
  hostile:  'rgba(239,68,68,0.85)',    // red
  unknown:  'rgba(140,148,158,0.7)',   // dim gray
};

/**
 * citedSlugs(text) → every ^slug in the text, in order (duplicates kept).
 *   citedSlugs('met ^mira and ^kael-x') → ['mira', 'kael-x']
 */
function citedSlugs(text) {
  return [...String(text || '').matchAll(/\^([a-z0-9][a-z0-9-]*)/g)].map(m => m[1]);
}

/**
 * renderCitations(text, npcMap) → HTML. Plain text is escaped; each ^slug
 * becomes a chip. Known slugs link to the NPC in the session log
 * (session-log.html?npc=slug), coloured by disposition. Unknown slugs get a
 * dimmed .npc-chip-unresolved. npcMap is a Map of slug → npc row.
 */
function renderCitations(text, npcMap) {
  if (!text) return '';
  const map = npcMap || new Map();
  // Split on ^slug tokens; the capture group keeps them in the output
  const parts = String(text).split(/(\^[a-z0-9][a-z0-9-]*)/g);
  return parts.map(part => {
    if (!part.startsWith('^')) return esc(part);
    const slug = part.slice(1);
    const npc  = map.get(slug);
    if (!npc) {
      return `<span class="npc-chip-unresolved" title="Unknown NPC: ^${esc(slug)}">^${esc(slug)}</span>`;
    }
    const color = DISP_CHIP_COLOR[npc.disposition] || DISP_CHIP_COLOR.unknown;
    const title = `${npc.name}${npc.role ? ' — ' + npc.role : ''} [${npc.disposition || 'unknown'}]`;
    return `<a class="npc-chip" href="session-log.html?npc=${encodeURIComponent(slug)}" data-npc-slug="${esc(slug)}"`
      + ` title="${esc(title)}" style="color:${color};border-color:${color.replace('0.85','0.3')};background:${color.replace('0.85','0.08')}">^${esc(slug)}</a>`;
  }).join('');
}

/**
 * citeTokenAt(value, pos) → the partial ^token the cursor sits in, or null.
 * { token, start } where start is the index of the ^ and token is the text
 * between the ^ and the cursor.
 *   citeTokenAt('hi ^mi', 6) → { token: 'mi', start: 3 }
 */
function citeTokenAt(value, pos) {
  const val = String(value || '');
  let i = pos - 1;
  while (i >= 0 && /[a-z0-9-]/.test(val[i])) i--;
  if (i < 0 || val[i] !== '^') return null;
  return { token: val.slice(i + 1, pos), start: i };
}

/** citeMatches(npcs, term, limit = 8) → NPCs whose slug or name contains term. */
function citeMatches(npcs, term, limit = 8) {
  const q = String(term || '').toLowerCase();
  return (npcs || [])
    .filter(n => (n.slug || '').includes(q) || (n.name || '').toLowerCase().includes(q))
    .slice(0, limit);
}


// ──────────────────────────────────────────────────────────────
//  MODULE EXPORT (Node / test runner only)
//  When loaded in a browser via <script>, module is undefined
//  and this block is skipped safely.
// ──────────────────────────────────────────────────────────────


// ══════════════════════════════════════════════════════════════
//  DUNGEON MAP  (dungeon.html)
//  Rooms form a tree: each room has three doors (left, center,
//  right). A door leads to a child room (dungeon_rooms.parent_id +
//  door), or carries a mark in the room's `doors` JSONB:
//    { left: { mark: 'locked' }, right: { mark: 'loop', to: '<room id>' } }
//  A loop is a door that led back to a room already on the map.
//  dungeons.trail is every room the party stood in, in order.
// ══════════════════════════════════════════════════════════════

const DUNGEON_DOORS       = ['left', 'center', 'right'];
const DUNGEON_DOOR_LABELS = { left: 'Left', center: 'Center', right: 'Right' };
const DUNGEON_DOOR_SHORT  = { left: 'L', center: 'C', right: 'R' };
const DUNGEON_MARKS = {
  locked:  { label: 'Locked',       icon: '🔒' },
  blocked: { label: 'Blocked/wall', icon: '🧱' },
  loop:    { label: 'Loops back',   icon: '↺' },
};
const DUNGEON_STATUS = {
  '':       { label: 'Unmarked', icon: ''   },
  safe:     { label: 'Safe',     icon: '🛡️' },
  danger:   { label: 'Danger',   icon: '☠️' },
  loot:     { label: 'Loot',     icon: '💎' },
  puzzle:   { label: 'Puzzle',   icon: '🧩' },
  npc:      { label: 'NPC',      icon: '🗣️' },
  exit:     { label: 'Exit',     icon: '🚪' },
  dead_end: { label: 'Dead end', icon: '⛔' },
};
const DUNGEON_TRAIL_MAX = 1000;

/**
 * dungeonMergeDraft(draft, saved) → the unsaved text to keep for a room, or
 * null when the database already has it.
 * draft = { text, base, sent }: what was typed, the notes it was typed over,
 * and the last text sent (its reply may have been lost). If somebody else
 * changed the notes meanwhile, both texts are kept.
 */
function dungeonMergeDraft(draft, saved) {
  if (!draft || typeof draft.text !== 'string') return null;
  const now = saved || '';
  if (draft.text === now) return null;
  if (now === (draft.base || '') || now === draft.sent || !now) return draft.text;
  return draft.text ? `${now}\n${draft.text}` : null;
}

/** Display name: the room's own name, else "Room <step>". */
function dungeonRoomLabel(room) {
  if (!room) return 'Unknown room';
  const name = String(room.name || '').trim();
  if (name) return name;
  return room.parent_id ? `Room ${room.step ?? '?'}` : 'Entrance';
}

/** A door's saved mark, cleaned: { mark, to? } or null. */
function dungeonDoorMark(room, door) {
  const m = room && room.doors && typeof room.doors === 'object' ? room.doors[door] : null;
  if (!m || typeof m !== 'object' || !DUNGEON_MARKS[m.mark]) return null;
  if (m.mark === 'loop') return isSafeId(m.to) ? { mark: 'loop', to: m.to } : null;
  return { mark: m.mark };
}

/** Child rooms of a room, in door order (left, center, right), then step. */
function dungeonChildren(rooms, id) {
  const order = d => { const i = DUNGEON_DOORS.indexOf(d); return i < 0 ? 9 : i; };
  return rooms.filter(r => r.parent_id === id && r.id !== id)
    .sort((a, b) => order(a.door) - order(b.door) || (a.step || 0) - (b.step || 0));
}

/**
 * What is behind one door of a room:
 *   { kind: 'room', room } | { kind: 'loop', room } | { kind: 'locked' }
 *   | { kind: 'blocked' } | { kind: 'open' } (not tried yet)
 * A real child room wins over a mark. A loop whose target is gone is open.
 */
function dungeonDoorState(rooms, room, door) {
  const child = rooms.find(r => r.parent_id === room.id && r.door === door && r.id !== room.id);
  if (child) return { kind: 'room', room: child };
  const m = dungeonDoorMark(room, door);
  if (!m) return { kind: 'open' };
  if (m.mark === 'loop') {
    const target = rooms.find(r => r.id === m.to);
    return target ? { kind: 'loop', room: target } : { kind: 'open' };
  }
  return { kind: m.mark };
}

/** Rooms from the entrance down to `id` (inclusive). Survives bad parent cycles. */
function dungeonPathTo(rooms, id) {
  const byId = new Map(rooms.map(r => [r.id, r]));
  const path = [];
  const seen = new Set();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : null;
  }
  return path;
}

/** Route as door letters from the entrance, e.g. ['R', 'C', 'L']. */
function dungeonRoute(rooms, id) {
  return dungeonPathTo(rooms, id).slice(1).map(r => DUNGEON_DOOR_SHORT[r.door] || '?');
}

/** Ids of a room and everything below it. */
function dungeonSubtreeIds(rooms, id) {
  const out = new Set([id]);
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift();
    for (const r of rooms) {
      if (r.parent_id === cur && !out.has(r.id)) { out.add(r.id); queue.push(r.id); }
    }
  }
  return out;
}

/** Doors of `parentId` that no other room uses (`exceptId` is the room being moved). */
function dungeonFreeDoors(rooms, parentId, exceptId = null) {
  return DUNGEON_DOORS.filter(d => !rooms.some(r => r.parent_id === parentId && r.door === d && r.id !== exceptId));
}

/** Step number for the next new room. */
function dungeonNextStep(rooms) {
  return rooms.reduce((m, r) => Math.max(m, Number(r.step) || 0), 0) + 1;
}

/** Trail without removed rooms, with back-to-back repeats collapsed. */
function dungeonPruneTrail(trail, removedIds) {
  const gone = removedIds instanceof Set ? removedIds : new Set(removedIds || []);
  const out = [];
  for (const id of Array.isArray(trail) ? trail : []) {
    if (!isSafeId(id) || gone.has(id)) continue;
    if (out[out.length - 1] !== id) out.push(id);
  }
  return out;
}

/** Trail with one more step (no repeat of the current room), capped in length. */
function dungeonPushTrail(trail, id) {
  const out = dungeonPruneTrail(trail, []);
  if (out[out.length - 1] !== id) out.push(id);
  return out.length > DUNGEON_TRAIL_MAX ? out.slice(out.length - DUNGEON_TRAIL_MAX) : out;
}

/** A room's doors JSONB without loop marks into removed rooms; null if nothing changed. */
function dungeonDoorsWithout(doors, removedIds) {
  if (!doors || typeof doors !== 'object') return null;
  const gone = removedIds instanceof Set ? removedIds : new Set(removedIds || []);
  let changed = false;
  const out = {};
  for (const [door, m] of Object.entries(doors)) {
    if (m && m.mark === 'loop' && gone.has(m.to)) { changed = true; continue; }
    out[door] = m;
  }
  return changed ? out : null;
}

/** How many times the trail entered each room: { id: n }. */
function dungeonVisitCounts(trail) {
  const out = {};
  for (const id of Array.isArray(trail) ? trail : []) out[id] = (out[id] || 0) + 1;
  return out;
}

/**
 * Undo the last step. Returns null when there is nothing to undo, else
 * { trail, current, removeId }. removeId is the room the step created,
 * when it is safe to drop: the newest room, entered only that once, with
 * nothing written on it, no rooms beyond it and no loop into it.
 */
function dungeonUndo(trail, rooms) {
  const t = dungeonPruneTrail(trail, []);
  if (t.length < 2) return null;
  const last = t[t.length - 1];
  const next = t.slice(0, -1);
  const room = rooms.find(r => r.id === last);
  const untouched = room && room.parent_id
    && !String(room.name || '').trim() && !String(room.notes || '').trim() && !room.status
    && !next.includes(last)
    && !rooms.some(r => r.parent_id === last)
    && !rooms.some(r => DUNGEON_DOORS.some(d => dungeonDoorMark(r, d)?.to === last))
    && (Number(room.step) || 0) === dungeonNextStep(rooms) - 1;
  return { trail: next, current: next[next.length - 1], removeId: untouched ? last : null };
}

/**
 * Tree layout in grid units: { pos: { id: { x, y } }, cols, rows }.
 * y is the depth below the entrance. A room with no children takes one
 * column; a parent sits over the middle of its children, so a straight
 * corridor stays one column wide no matter which doors it used.
 */
function dungeonLayout(rooms) {
  const ids  = new Set(rooms.map(r => r.id));
  const pos  = {};
  const seen = new Set();
  let next = 0, rows = 0;
  const place = (room, depth) => {
    seen.add(room.id);
    rows = Math.max(rows, depth + 1);
    const kids = dungeonChildren(rooms, room.id).filter(c => !seen.has(c.id));
    kids.forEach(c => seen.add(c.id));
    let x;
    if (!kids.length) { x = next; next += 1; }
    else {
      const xs = kids.map(c => place(c, depth + 1));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    pos[room.id] = { x, y: depth };
    return x;
  };
  const byStep = [...rooms].sort((a, b) => (a.step || 0) - (b.step || 0));
  for (const r of byStep) if (!(r.parent_id && ids.has(r.parent_id)) && !seen.has(r.id)) place(r, 0);
  for (const r of byStep) if (!seen.has(r.id)) place(r, 0);   // parent cycle: show it anyway
  return { pos, cols: next, rows };
}

// ══════════════════════════════════════════════════════════════
//  TOAST NOTIFICATION
//  showToast(msg, dur?)
//
//  Shows a brief notification at the bottom of the screen.
//  Injects the #toast div into the document body on first call
//  so pages don't need to include the element themselves.
// ══════════════════════════════════════════════════════════════

function showToast(msg, dur = 2800) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._to);
  t._to = setTimeout(() => t.classList.remove('show'), dur);
}

// ══════════════════════════════════════════════════════════════
//  SIDENAV COMPONENT
//  buildSidenav(activeHref)
//
//  Writes the full sidenav HTML into #nexus-nav-root and wires
//  up the hamburger toggle and overlay.  Call once per page:
//
//    buildSidenav('party-roster.html');
//
//  Module links are hidden when their module is disabled via
//  MODULE_ENABLED (set by loadModuleSettings in nexus-config.js).
//  Admin and Dashboard are always visible.
// ══════════════════════════════════════════════════════════════

const NAV_LINKS = [
  { href: 'index.html',        icon: '⬡',  label: 'Dashboard'    },
  { href: 'party-roster.html', icon: '👥', label: 'Party Roster' },
  { href: 'treasury.html',     icon: '💰', label: 'Treasury'     },
  { href: 'loot-tracker.html', icon: '⚔️', label: 'Loot Tracker' },
  { href: 'session-log.html',  icon: '📋', label: 'Session Log'  },
  { href: 'combat.html',       icon: '🗡️', label: 'Combat'       },
  { href: 'dungeon.html',      icon: '🌀', label: 'Dungeon'      },
  { href: 'admin.html',        icon: '⚙',  label: 'Admin'        },
];

// Maps page hrefs to their MODULE_ENABLED key (Dashboard+Admin have none)
const NAV_MODULE_KEY = {
  'party-roster.html': 'partyRoster',
  'treasury.html':     'treasury',
  'loot-tracker.html': 'lootTracker',
  'session-log.html':  'sessionLog',
  'combat.html':       'combat',
  'dungeon.html':      'dungeon',
};

function buildSidenav(activeHref) {
  const root = document.getElementById('nexus-nav-root');
  if (!root) return;

  const linksHtml = NAV_LINKS.map(link => {
    const modKey = NAV_MODULE_KEY[link.href];
    // Module links respect visibility; Dashboard + Admin always shown
    const hidden = (modKey && typeof isModuleEnabled === 'function' && !isModuleEnabled(modKey))
      ? ' style="display:none"' : '';
    const active = link.href === activeHref ? ' active' : '';
    return (
      `    <a class="sidenav-link${active}" href="${link.href}"${hidden}>\n` +
      `      <span class="nav-icon">${link.icon}</span>\n` +
      `      <span class="nav-label">${link.label}</span>\n` +
      `      <span class="nav-pip"></span>\n` +
      `    </a>`
    );
  }).join('\n');

  root.innerHTML =
    `<button class="nav-toggle" id="navToggle" aria-label="Toggle navigation">\n` +
    `  <span></span><span></span><span></span>\n` +
    `</button>\n` +
    `<div class="nav-overlay" id="navOverlay"></div>\n` +
    `<nav class="sidenav" id="sidenav">\n` +
    `  <a class="sidenav-logo" href="index.html">\n` +
    `    <div class="sidenav-logo-top">⚙ nexus</div>\n` +
    `    <div class="sidenav-logo-name">NEXUS</div>\n` +
    `    <div class="sidenav-logo-sub">campaign system</div>\n` +
    `  </a>\n` +
    `  <div class="sidenav-section">Modules</div>\n` +
    `  <div class="sidenav-links">\n` +
    linksHtml + '\n' +
    `  </div>\n` +
    `  <div class="sidenav-bottom"><div class="sidenav-auth" id="nexusAuthSlot"></div>nexus // v1.0.0</div>\n` +
    `</nav>`;

  // Wire toggle and overlay now that they exist in the DOM
  document.getElementById('navToggle').addEventListener('click', () => {
    document.getElementById('sidenav').classList.contains('nav-open')
      ? closeNav() : openNav();
  });
  document.getElementById('navOverlay').addEventListener('click', closeNav);
  if (typeof renderNexusAuthSlot === 'function') renderNexusAuthSlot();
}

function openNav() {
  document.getElementById('sidenav').classList.add('nav-open');
  document.getElementById('navOverlay').classList.add('nav-open');
}

function closeNav() {
  document.getElementById('sidenav').classList.remove('nav-open');
  document.getElementById('navOverlay').classList.remove('nav-open');
}

if (typeof module !== 'undefined') {
  module.exports = {
    uid,
    fmt,
    esc,
    isSafeId,
    safeCssColor,
    cleanDbRows,
    showToast,
    openNav,
    closeNav,
    buildSidenav,
    NAV_LINKS,
    NAV_MODULE_KEY,
    abilityMod,
    modStr,
    computeCheck,
    computeNetEffects,
    isPartyHolder,
    COMBAT_ABILITIES,
    parseDice,
    diceAvg,
    formatDice,
    profFromLevel,
    cantripTier,
    hitChance,
    critChance,
    ROLL_MODES,
    normalizeRollMode,
    isSpendable,
    saveFailChance,
    effectiveProf,
    effectiveAbilityMod,
    SETTABLE_STATS,
    effectiveStat,
    fxNeedsValue,
    DAMAGE_FX_STATS,
    collectStatEffects,
    itemAffectsMember,
    syncFxSetOption,
    isAtWill,
    isPrepared,
    combatBreakdown,
    expectedDamage,
    rankCombatOptions,
    COMBAT_KINDS,
    COMBAT_ACTIONS,
    COMBAT_RESOLVES,
    validateCombatOption,
    combatKind,
    isWeaponItem,
    WEAPON_SCOPED_STATS,
    weaponBonus,
    combatContext,
    COMBAT_TARGET_DEFAULTS,
    normalizeCombatTarget,
    recalcVaultFromLedger,
    calcSplitShares,
    getMemberNetWorth,
    LOOT_GROUP_EMOJI,
    DAMAGE_TYPES,
    lootTypeEmoji,
    slugify,
    DISP_CHIP_COLOR,
    citedSlugs,
    renderCitations,
    citeTokenAt,
    citeMatches,
    MEMBER_COLORS,
    MEMBER_STATUS,
    memberColor,
    memberInitials,
    memberPortraitHtml,
    PORTRAIT_BUCKET,
    portraitObjectPath,
    portraitFileName,
    DUNGEON_DOORS,
    DUNGEON_DOOR_LABELS,
    DUNGEON_DOOR_SHORT,
    DUNGEON_MARKS,
    DUNGEON_STATUS,
    DUNGEON_TRAIL_MAX,
    dungeonRoomLabel,
    dungeonDoorMark,
    dungeonChildren,
    dungeonDoorState,
    dungeonPathTo,
    dungeonRoute,
    dungeonSubtreeIds,
    dungeonFreeDoors,
    dungeonNextStep,
    dungeonPruneTrail,
    dungeonMergeDraft,
    dungeonPushTrail,
    dungeonDoorsWithout,
    dungeonVisitCounts,
    dungeonUndo,
    dungeonLayout,
  };
}
