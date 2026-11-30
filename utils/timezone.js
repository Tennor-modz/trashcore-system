'use strict';
// ============================================================
//  utils/timezone.js — timezone helpers (EAT, UTC, Africa/Nairobi, UTC+3 ...)
// ============================================================

// Common abbreviations -> IANA zone. Abbreviations with DST follow the zone's rules.
const ABBR = {
  UTC: 'UTC', GMT: 'UTC', Z: 'UTC',
  EAT: 'Africa/Nairobi', WAT: 'Africa/Lagos', CAT: 'Africa/Harare', SAST: 'Africa/Johannesburg',
  EET: 'Europe/Athens', CET: 'Europe/Paris', WET: 'Europe/Lisbon', BST: 'Europe/London', MSK: 'Europe/Moscow',
  IST: 'Asia/Kolkata', PKT: 'Asia/Karachi', GST: 'Asia/Dubai', ICT: 'Asia/Bangkok', WIB: 'Asia/Jakarta',
  SGT: 'Asia/Singapore', HKT: 'Asia/Hong_Kong', PHT: 'Asia/Manila', CST_CN: 'Asia/Shanghai',
  JST: 'Asia/Tokyo', KST: 'Asia/Seoul', AEST: 'Australia/Brisbane', AEDT: 'Australia/Sydney',
  ACST: 'Australia/Darwin', AWST: 'Australia/Perth', NZST: 'Pacific/Auckland',
  EST: 'America/New_York', EDT: 'America/New_York', CST: 'America/Chicago', CDT: 'America/Chicago',
  MST: 'America/Denver', MDT: 'America/Denver', PST: 'America/Los_Angeles', PDT: 'America/Los_Angeles',
  AKST: 'America/Anchorage', HST: 'Pacific/Honolulu', BRT: 'America/Sao_Paulo', ART: 'America/Argentina/Buenos_Aires',
};

function validIana(zone) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; }
}

// Returns { zone, offsetMin, label } or null when the input is not understood.
function resolveTz(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const up = raw.toUpperCase().replace(/\s+/g, '');

  // UTC+3, GMT-5, UTC+05:30, +03:00, +3
  const m = up.match(/^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/);
  if (m) {
    const mins = (parseInt(m[2], 10) * 60 + parseInt(m[3] || '0', 10)) * (m[1] === '-' ? -1 : 1);
    if (Math.abs(mins) > 14 * 60) return null;
    const hh = String(Math.floor(Math.abs(mins) / 60)).padStart(2, '0');
    const mm = String(Math.abs(mins) % 60).padStart(2, '0');
    return { zone: null, offsetMin: mins, label: `UTC${mins < 0 ? '-' : '+'}${hh}:${mm}` };
  }

  if (ABBR[up]) return { zone: ABBR[up], offsetMin: null, label: up === 'Z' ? 'UTC' : up };

  // IANA name, case-insensitive (africa/nairobi -> Africa/Nairobi)
  if (raw.includes('/') || up === 'UTC') {
    const fixed = raw.split('/').map((p) => p.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('_')).join('/');
    if (validIana(fixed)) return { zone: fixed, offsetMin: null, label: fixed };
    if (validIana(raw)) return { zone: raw, offsetMin: null, label: raw };
  }
  return null;
}

// Format a unix-ms timestamp in the resolved timezone.
function formatInTz(ms, spec, clock = '24') {
  const tz = typeof spec === 'string' ? resolveTz(spec) : spec;
  const use = tz || { zone: 'UTC', offsetMin: null, label: 'UTC' };
  const hour12 = String(clock) === '12';

  let when = new Date(ms);
  let zone = use.zone;
  if (use.offsetMin !== null && use.offsetMin !== undefined) {
    when = new Date(ms + use.offsetMin * 60000);
    zone = 'UTC';
  }

  const f = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...opts }).format(when);
  return {
    time: f({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12 }).toUpperCase(),
    day: f({ weekday: 'long' }),
    date: f({ day: '2-digit', month: 'short', year: 'numeric' }),
    label: use.label,
  };
}

module.exports = { resolveTz, formatInTz, ABBR };
