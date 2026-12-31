/*
 * lookup.js — "Look it up" link-outs for the aircraft detail card.
 *
 * UMD: a plain <script> (global `Lookup`) and require() in Node. Pure functions: no DOM, no network, no storage.
 *
 * This only BUILDS URLs. Nothing is fetched, nothing is sent to our server, no keys, no logins. The app puts the
 * result in <a target="_blank" rel="noopener noreferrer"> links, so the user's browser navigates to the other
 * site only when they press one.
 *
 * Safety rules (every one has a test in test/lookup.test.js):
 *   - Every identifier is validated against a strict charset BEFORE it is used; an invalid one is dropped, never
 *     "cleaned up" into something else (a callsign like `UAL1"><img>` is not a callsign, so no link is built).
 *   - Every value placed in a URL goes through encodeURIComponent. Path segments are validated first as well.
 *   - Free text (the query the user may edit, the airline name from the upstream route feed) is stripped of control
 *     characters and length-capped. It only ever travels as an encoded query-string value.
 *   - The functions take no coordinates at all, so the observer's position cannot end up in a link.
 *   - Every returned URL is https:// on a fixed, hard-coded host.
 *
 * Which queries are offered, and why (people post about flights in these ways):
 *   1. Flight number in IATA form ("UA123"): what passengers, delay/complaint posts and airline accounts use.
 *      Derived from the ICAO callsign ("UAL123") with a table of ~150 airline prefixes, only when it is certain.
 *   2. Callsign ("UAL123"): what spotters, ATC clips and tracker screenshots use.
 *   3. Registration / tail number ("N123AB", "G-EUUU"): spotters tag these on photos; the best query for
 *      general-aviation, military, rare or charter aircraft that have no flight number worth searching.
 *   4. Route: "JFK to LHR" (how people write it), "JFK LHR", and the ICAO pair "KJFK EGLL" (spotter / pilot style).
 *   5. Airline + route: "United Airlines JFK to LHR".
 *   Default (what the box is pre-filled with): the IATA flight number, else the callsign, else the registration.
 *   Without a route the route presets are simply absent; without a callsign AND a registration the whole social
 *   group is hidden (a bare airport pair would be noise, and there is nothing specific to search for).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Lookup = factory();
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_QUERY = 120;       // characters of query text we will put in a URL
  var MAX_AIRLINE = 40;

  // ------------------------------------------------------------------------------ validation
  var CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;                    // ICAO flight identifier: 2..8 alphanumerics
  var REG_RE = /^[A-Z0-9][A-Z0-9-]{1,9}$/;                // N123AB, G-EUUU, D-AIMA, JA801A, 7T-VJA ...
  var HEX_RE = /^[0-9A-F]{6}$/;                           // ICAO 24-bit address (readsb "~abc123" non-ICAO ids are rejected)
  var IATA_AP_RE = /^[A-Z]{3}$/;
  var ICAO_AP_RE = /^[A-Z0-9]{4}$/;

  /** encodeURIComponent plus the five characters it leaves alone (' ( ) ! *), so a URL never carries a quote. */
  function enc(s) { return encodeURIComponent(s).replace(/[!'()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16).toUpperCase(); }); }

  function str(x) { return typeof x === 'string' ? x : ''; }
  function upTrim(x) { return str(x).trim().toUpperCase(); }

  /** A valid ICAO callsign (upper-cased) or ''. */
  function cleanCallsign(x) { var c = upTrim(x); return CALLSIGN_RE.test(c) ? c : ''; }
  /** A valid registration (upper-cased) or ''. Needs at least one letter or digit pair; no spaces, no punctuation but "-". */
  function cleanReg(x) { var r = upTrim(x); return REG_RE.test(r) && !/--/.test(r) && !/-$/.test(r) ? r : ''; }
  /** A valid 24-bit ICAO hex, UPPER case, or ''. */
  function cleanHex(x) { var h = upTrim(x); return HEX_RE.test(h) ? h : ''; }
  function cleanIata(x) { var c = upTrim(x); return IATA_AP_RE.test(c) ? c : ''; }
  function cleanIcaoAp(x) { var c = upTrim(x); return ICAO_AP_RE.test(c) ? c : ''; }

  /**
   * Free text for a search box: control characters and angle brackets / backslashes / quotes' worst offenders
   * removed, whitespace collapsed, capped. NOT an HTML or URL escape (encodeURIComponent does that later); it just
   * keeps junk and giant strings out of the box and the URL. Returns '' when nothing is left.
   */
  function sanitizeQuery(x, max) {
    var s = str(x)
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ')   // controls, zero-width, bidi overrides
      .replace(/[<>\\`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    var cap = max || MAX_QUERY;
    if (s.length > cap) s = s.slice(0, cap).replace(/\s+\S*$/, '').trim() || s.slice(0, cap);
    return s;
  }

  /** Airline name coming from the upstream route feed: letters, digits, space and a few name punctuation marks only. */
  function cleanAirline(x) {
    var s = str(x).replace(/\s+/g, ' ').trim();
    // anything that is not a plain name (markup, quotes, operators, control characters, absurd length) is garbage,
    // not an airline: drop it entirely rather than "repair" it into a strange search term
    return s.length > MAX_AIRLINE || !/^[\p{L}\p{N} .&'-]+$/u.test(s) ? '' : s;
  }

  // ------------------------------------------------------------------------------ ICAO -> IATA airline prefixes
  // Best effort, major scheduled / cargo carriers. A prefix missing from here simply means no IATA preset (the
  // callsign preset still works). Never guessed: an unknown prefix yields ''.
  var AIRLINES = {
    // North America
    UAL: 'UA', AAL: 'AA', DAL: 'DL', SWA: 'WN', ASA: 'AS', JBU: 'B6', NKS: 'NK', FFT: 'F9', HAL: 'HA', AAY: 'G4', SCX: 'SY',
    VXP: 'XP', BZE: 'MX', SKW: 'OO', RPA: 'YX', EDV: '9E', ENY: 'MQ', ASH: 'YV', QXE: 'QX', CPZ: 'C5', GJS: 'G7', PDT: 'PT',
    ACA: 'AC', WJA: 'WS', TSC: 'TS', POE: 'PD', FLE: 'F8', JZA: 'QK', SWG: 'WG', AMX: 'AM', VOI: 'Y4', VIV: 'VB', CMP: 'CM',
    FDX: 'FX', UPS: '5X', GTI: '5Y', ABX: 'GB', ATN: 'KZ', CLX: 'CV',
    // Europe
    BAW: 'BA', VIR: 'VS', EZY: 'U2', EZS: 'DS', EXS: 'LS', TOM: 'BY', RYR: 'FR', EIN: 'EI', AFR: 'AF', DLH: 'LH', EWG: 'EW',
    KLM: 'KL', TRA: 'HV', IBE: 'IB', IBS: 'YW', VLG: 'VY', TAP: 'TP', AEA: 'UX', SWR: 'LX', EDW: 'WK', AUA: 'OS', BEL: 'SN',
    SAS: 'SK', NOZ: 'DY', FIN: 'AY', WIF: 'WF', ICE: 'FI', LOT: 'LO', CSA: 'OK', AZA: 'AZ', ITY: 'AZ', AEE: 'A3', ROT: 'RO',
    TVF: 'TO', WZZ: 'W6', WUK: 'W9', BCS: 'QY', CFG: 'DE', TUI: 'X3', NAX: 'DY', THY: 'TK', PGT: 'PC', AJA: 'VF', LGL: 'LG',
    BTI: 'BT', ELY: 'LY', ISR: '6H', AFL: 'SU', SDM: 'FV', UAF: 'UF', CTN: 'OU',
    // Middle East / Africa
    UAE: 'EK', QTR: 'QR', ETD: 'EY', SVA: 'SV', GFA: 'GF', OMA: 'WY', KAC: 'KU', RJA: 'RJ', MEA: 'ME', ETH: 'ET', SAA: 'SA',
    KQA: 'KQ', MSR: 'MS', RAM: 'AT', DAH: 'AH', TAR: 'TU',
    // Asia / Pacific
    SIA: 'SQ', CPA: 'CX', HDA: 'KA', JAL: 'JL', ANA: 'NH', APJ: 'MM', AAR: 'OZ', KAL: 'KE', CCA: 'CA', CES: 'MU', CSN: 'CZ', CHH: 'HU',
    CXA: 'MF', CSH: 'FM', CDG: 'SC', CQH: '9C', EVA: 'BR', CAL: 'CI', MAS: 'MH', THA: 'TG', GIA: 'GA', PAL: 'PR', CEB: '5J',
    HVN: 'VN', VJC: 'VJ', AIC: 'AI', IGO: '6E', AXB: 'IX', SEJ: 'SG', JST: 'JQ', AXM: 'AK', TGW: 'TR', SLK: 'MI',
    // Oceania / South America
    QFA: 'QF', VOZ: 'VA', ANZ: 'NZ', LAN: 'LA', LPE: 'LP', TAM: 'JJ', GLO: 'G3', AZU: 'AD', AVA: 'AV', ARG: 'AR'
  };

  /** "UAL123" -> "UA123"; "" when the prefix is unknown or the callsign is not airline + plain number. */
  function iataFlight(callsign) {
    var c = cleanCallsign(callsign);
    var m = /^([A-Z]{3})0*(\d{1,4})$/.exec(c);
    if (!m || !Object.prototype.hasOwnProperty.call(AIRLINES, m[1])) return '';
    return AIRLINES[m[1]] + m[2];
  }

  // ------------------------------------------------------------------------------ query presets
  /**
   * info: { callsign, reg, hex, route: { origin:{iata,icao}, destination:{iata,icao}, airline } | null }
   * Returns [{ id, label, query }] in preference order; the first is the default. [] => hide the social group.
   */
  function presets(info) {
    info = info || {};
    var cs = cleanCallsign(info.callsign), reg = cleanReg(info.reg);
    var out = [], seen = {};
    function add(id, label, query) {
      query = sanitizeQuery(query);
      var k = query.toUpperCase();
      if (!query || seen[k]) return;
      seen[k] = true;
      out.push({ id: id, label: label, query: query });
    }
    if (!cs && !reg) return out;
    var fn = iataFlight(cs);
    if (fn) add('flight', 'Flight', fn);
    if (cs) add('callsign', 'Callsign', cs);
    if (reg) add('reg', 'Tail number', reg);
    var rt = info.route || null;
    if (rt && rt.origin && rt.destination) {
      var oi = cleanIata(rt.origin.iata), di = cleanIata(rt.destination.iata);
      var oc = cleanIcaoAp(rt.origin.icao), dc = cleanIcaoAp(rt.destination.icao);
      var airline = cleanAirline(rt.airline);
      if (oi && di) {
        add('route', 'Route', oi + ' to ' + di);
        add('route-codes', 'Route codes', oi + ' ' + di);
        if (airline) add('airline-route', 'Airline + route', airline + ' ' + oi + ' to ' + di);
      }
      if (oc && dc) add('route-icao', 'ICAO route', oc + ' ' + dc);
    }
    return out;
  }

  // ------------------------------------------------------------------------------ site table
  /** Free-text search sites. url(q) takes a SANITISED query and returns an https URL. */
  var SOCIAL = [
    { id: 'x', label: 'X', build: function (q) { return 'https://x.com/search?q=' + enc(q) + '&f=live'; } },
    { id: 'bluesky', label: 'Bluesky', build: function (q) { return 'https://bsky.app/search?q=' + enc(q); } },
    { id: 'reddit', label: 'Reddit', build: function (q) { return 'https://www.reddit.com/search/?q=' + enc(q); } },
    { id: 'youtube', label: 'YouTube', build: function (q) { return 'https://www.youtube.com/results?search_query=' + enc(q); } },
    { id: 'tiktok', label: 'TikTok', build: function (q) { return 'https://www.tiktok.com/search?q=' + enc(q); } }
    // Not offered: Instagram (no logged-out text-search URL: /explore/search redirects to the login page and only
    // hashtags are addressable); Mastodon (decentralised, there is no single instance to search).
  ];

  /** URL for a social site and a (user-editable) query, or '' when either is unusable. */
  function socialUrl(siteId, query) {
    var q = sanitizeQuery(query);
    if (!q) return '';
    for (var i = 0; i < SOCIAL.length; i++) if (SOCIAL[i].id === siteId) return SOCIAL[i].build(q);
    return '';
  }

  /** Flight-tracker / reference links from identifiers (independent of the editable query). Invalid ids drop their link. */
  function trackingLinks(info) {
    info = info || {};
    var cs = cleanCallsign(info.callsign), hex = cleanHex(info.hex), out = [];
    if (cs) {
      out.push({ id: 'flightaware', label: 'FlightAware', url: 'https://www.flightaware.com/live/flight/' + enc(cs) });
      out.push({ id: 'fr24', label: 'Flightradar24', url: 'https://www.flightradar24.com/' + enc(cs.toLowerCase()) });
    }
    if (hex) {
      out.push({ id: 'adsbx', label: 'ADS-B Exchange', url: 'https://globe.adsbexchange.com/?icao=' + enc(hex.toLowerCase()) });
      out.push({ id: 'planespotters', label: 'Planespotters', url: 'https://www.planespotters.net/hex/' + enc(hex) });
    }
    return out;
  }

  /** Everything the card needs in one call. */
  function build(info) {
    var p = presets(info);
    return {
      presets: p,
      defaultQuery: p.length ? p[0].query : '',
      social: p.length ? SOCIAL.map(function (s) { return { id: s.id, label: s.label }; }) : [],
      tracking: trackingLinks(info)
    };
  }

  /** Every host we can ever link to (the tests assert nothing else appears). */
  var HOSTS = ['x.com', 'bsky.app', 'www.reddit.com', 'www.youtube.com', 'www.tiktok.com',
    'www.flightaware.com', 'www.flightradar24.com', 'globe.adsbexchange.com', 'www.planespotters.net'];

  return {
    MAX_QUERY: MAX_QUERY, HOSTS: HOSTS, AIRLINES: AIRLINES, SOCIAL: SOCIAL,
    cleanCallsign: cleanCallsign, cleanReg: cleanReg, cleanHex: cleanHex, cleanIata: cleanIata, cleanIcaoAp: cleanIcaoAp,
    cleanAirline: cleanAirline, sanitizeQuery: sanitizeQuery, iataFlight: iataFlight,
    presets: presets, socialUrl: socialUrl, trackingLinks: trackingLinks, build: build
  };
});
