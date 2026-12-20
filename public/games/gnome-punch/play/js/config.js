/* Static game data: upgrades, power-ups, gnome types, planets and the difficulty curve. */
(function () {
  'use strict';

  /* ---------- permanent upgrades bought with Crumbs ---------- */
  const UPGRADES = [
    { id: 'speed', icon: '⚡', name: 'Quicker Fists', max: 10, base: 30, grow: 1.5,
      desc: 'Every limb recovers faster between punches.',
      fmt: l => (1 / (0.44 * Math.pow(0.88, l))).toFixed(1) + ' punches/sec per limb' },
    { id: 'reach', icon: '🦾', name: 'Long Arms', max: 8, base: 40, grow: 1.55,
      desc: 'Punch farther up the screen, with a wider hit zone.',
      fmt: l => 'Reach ' + Math.round(50 * (1 + 0.1 * l)) + '% of the screen' },
    { id: 'power', icon: '💥', name: 'Fist Power', max: 10, base: 35, grow: 1.5,
      desc: 'Hit harder. Armoured gnomes and bosses crumble faster.',
      fmt: l => (1 + 0.5 * l).toFixed(1) + 'x damage' },
    { id: 'duration', icon: '⏱️', name: 'Power-Up Time', max: 8, base: 30, grow: 1.45,
      desc: 'Collected power-ups last longer.',
      fmt: l => (8 + 1.5 * l).toFixed(1) + ' seconds' },
    { id: 'luck', icon: '🍀', name: 'Lucky Drops', max: 8, base: 40, grow: 1.45,
      desc: 'Punched gnomes drop power-ups more often.',
      fmt: l => Math.round(Math.min(40, 10 + 2 * l)) + '% drop chance' },
    { id: 'plate', icon: '🍪', name: 'Bigger Plate', max: 5, base: 60, grow: 1.8,
      desc: 'Start every stage with extra cookies.',
      fmt: l => (5 + l) + ' cookies' }
  ];

  /* ---------- temporary power-ups dropped by gnomes ---------- */
  const POWERS = {
    turbo: { icon: '⚡', name: 'TURBO FISTS',  color: '#ffd23f', min: 1, w: 3, desc: 'Punch twice as fast.' },
    reach: { icon: '🦾', name: 'LONG ARMS',    color: '#4cc3ff', min: 1, w: 3, desc: 'Reach farther and hit wider.' },
    hands: { icon: '🥊', name: 'BOTH HANDS',   color: '#ff5a5f', min: 2, w: 3, desc: 'A second fist joins in. Two limbs, double the rhythm.' },
    feet:  { icon: '🥾', name: 'HANDS & FEET', color: '#7bed5b', min: 3, w: 2, desc: 'Four limbs! Boots kick with a wide sweep.' },
    nose:  { icon: '👃', name: 'RUDOLPH NOSE', color: '#ff2d55', min: 4, w: 2, desc: 'A glowing nose-boop. Giant shockwave, hits everything nearby.' }
  };

  /* ---------- gnome types ---------- */
  const GNOMES = {
    gnome:    { name: 'Gnome',        hat: '#d62f3a', body: '#2f7d4f', hp: 1, speed: 1.0,  size: 1.0,  w: 10, min: 1, crumbs: 1 },
    sprinter: { name: 'Sprinter',     hat: '#1fbf4f', body: '#e0a21a', hp: 1, speed: 1.8,  size: 0.92, w: 4,  min: 2, crumbs: 1 },
    tank:     { name: 'Bucket Tank',  hat: '#3563d6', body: '#6b4a2f', hp: 3, speed: 0.7,  size: 1.22, w: 3,  min: 3, crumbs: 3, bucket: true },
    ninja:    { name: 'Shadow Gnome', hat: '#6a3bd1', body: '#2a2540', hp: 1, speed: 1.1,  size: 1.0,  w: 3,  min: 4, crumbs: 2, cloak: true, zig: true },
    jet:      { name: 'Jet Gnome',    hat: '#ff8a1f', body: '#3aa0c8', hp: 1, speed: 1.35, size: 1.0,  w: 3,  min: 5, crumbs: 2, fly: true },
    golden:   { name: 'Golden Gnome', hat: '#ffd23f', body: '#ffb300', hp: 2, speed: 0,    size: 0.95, w: 0,  min: 2, crumbs: 25, special: true }
  };

  /* ---------- places in the galaxy ---------- */
  const PLANETS = [
    { name: 'Frosty Fudge Moon',        sky: ['#0a1a4a', '#6fb7ff'], ground: ['#d9ecff', '#8fb8e6'], line: '#ffffff', mount: '#a9cdf5', mount2: '#7ea9de', body: { x: .78, y: .12, r: 70, c1: '#ffffff', c2: '#9ec9ff' }, amb: 'snow' },
    { name: 'Peppermint Pulsar Station', sky: ['#2a0a3a', '#ff7ab8'], ground: ['#ffd6e8', '#e8508c'], line: '#ffffff', mount: '#d8498c', mount2: '#b0286b', body: { x: .2, y: .14, r: 58, c1: '#ffffff', c2: '#ff9ec7', ring: true }, amb: 'sparkle' },
    { name: 'Mount Mince Pie',          sky: ['#2b0606', '#ff6a2b'], ground: ['#7a321a', '#2f0f06'], line: '#ff9a3c', mount: '#4a1608', mount2: '#2e0c04', body: { x: .75, y: .15, r: 60, c1: '#ffe39a', c2: '#ff7a2b' }, amb: 'ember' },
    { name: 'Gingerbread Gas Giant',    sky: ['#2c1304', '#e89a3c'], ground: ['#c0713a', '#6a3512'], line: '#ffd9a0', mount: '#8a4a1d', mount2: '#5e3010', body: { x: .3, y: .17, r: 92, c1: '#ffd08a', c2: '#c26a1f', ring: true }, amb: 'sparkle' },
    { name: 'Eggnog Ocean World',       sky: ['#082a3a', '#7fe3d6'], ground: ['#fff1c9', '#d9b05c'], line: '#ffffff', mount: '#4fb9b0', mount2: '#2f8f8c', body: { x: .72, y: .13, r: 64, c1: '#fff7d6', c2: '#ffd36b' }, amb: 'bubble' },
    { name: 'Neon Nutcracker Nexus',    sky: ['#0b0224', '#ff2fb3'], ground: ['#1a0a3a', '#0a0220'], line: '#00f0ff', mount: '#2a0a5a', mount2: '#16033a', body: { x: .25, y: .13, r: 54, c1: '#00f0ff', c2: '#7a2bff' }, amb: 'sparkle' },
    { name: 'Jingle Jungle Prime',      sky: ['#03210f', '#7fe06a'], ground: ['#3a9a46', '#0f4a1c'], line: '#c9ffb0', mount: '#1f7a35', mount2: '#0f5a24', body: { x: .8, y: .12, r: 56, c1: '#f4ffd0', c2: '#9be86a' }, amb: 'leaf' },
    { name: 'Sugarplum Singularity',    sky: ['#040010', '#7a2bff'], ground: ['#2a0f55', '#0c0420'], line: '#d19bff', mount: '#3a1478', mount2: '#220a50', body: { x: .5, y: .15, r: 62, c1: '#000000', c2: '#b45bff', ring: true }, amb: 'sparkle' },
    { name: 'Tinsel Asteroid Belt',     sky: ['#050818', '#8fa9d8'], ground: ['#a6b2cc', '#4c566e'], line: '#ffffff', mount: '#6e7a96', mount2: '#4c566e', body: { x: .22, y: .12, r: 48, c1: '#ffffff', c2: '#b5c3e6' }, amb: 'sparkle' },
    { name: 'Cocoa Crater',             sky: ['#1c0f08', '#b8764a'], ground: ['#7a4a2c', '#2e1a0e'], line: '#e0b08a', mount: '#5a331c', mount2: '#3a200f', body: { x: .78, y: .15, r: 66, c1: '#ffe0c2', c2: '#c98b5b' }, amb: 'ash' },
    { name: 'Holly Hollow Nebula',      sky: ['#1a0508', '#2fb35a'], ground: ['#238040', '#0a2e16'], line: '#ff6a6a', mount: '#146b30', mount2: '#0a4a20', body: { x: .3, y: .14, r: 58, c1: '#ff8a8a', c2: '#c01c28' }, amb: 'sparkle' },
    { name: 'Starlight Snowglobe',      sky: ['#10153f', '#b9c8ff'], ground: ['#f4f7ff', '#aab8e8'], line: '#ffffff', mount: '#c7d3ff', mount2: '#9eb0f0', body: { x: .72, y: .13, r: 60, c1: '#ffffff', c2: '#c9d5ff' }, amb: 'snow' }
  ];

  const ARENAS = [
    { name: 'Syndicate Gridiron',      field: true, sky: ['#050a1e', '#1a3a8f'], ground: ['#20803d', '#0f4a22'], line: '#ffffff', amb: 'sparkle', glow: '#9fc4ff' },
    { name: 'Black-Market Coliseum',   field: true, sky: ['#1a0505', '#8a1f1f'], ground: ['#2f7a2f', '#123d12'], line: '#ffe0c0', amb: 'ember',   glow: '#ffb08a' },
    { name: "Donald's Doom Dome",      field: true, sky: ['#0a0518', '#6a1fb0'], ground: ['#1f6f4a', '#0b3a28'], line: '#e8d0ff', amb: 'sparkle', glow: '#d19bff' }
  ];

  /* ---------- limbs the player can punch with ---------- */
  const LIMBS = [
    { id: 'handR', kind: 'hand', hx: 0.66 },
    { id: 'handL', kind: 'hand', hx: 0.34 },
    { id: 'footL', kind: 'foot', hx: 0.12 },
    { id: 'footR', kind: 'foot', hx: 0.88 },
    { id: 'nose',  kind: 'nose', hx: 0.50 }
  ];

  /* ---------- difficulty curve ----------
     Stages come in blocks of six: five gnome stages, then a boss.
     "tier" = how many bosses have been faced; it drives the real difficulty jump. */
  function stageInfo(n) {
    const i = n - 1;
    const tier = Math.floor(i / 6);
    const cyc = i % 6;
    const isBoss = cyc === 5;
    const planet = isBoss ? ARENAS[tier % ARENAS.length] : PLANETS[(tier * 5 + cyc) % PLANETS.length];
    return {
      stage: n, tier, cyc, isBoss, planet, sector: tier + 1,
      goal: isBoss ? 0 : Math.min(50, 12 + cyc * 3 + tier * 4),
      speedMul: 1 + tier * 0.22 + (isBoss ? 0 : cyc * 0.05),
      gap: Math.max(0.34, 1.35 * Math.pow(0.9, tier * 2 + cyc * 0.6)),
      seed: (n * 7919) % 100000 + 13
    };
  }

  function bossStats(tier) {
    const maxHp = 70 + 45 * tier;
    return {
      maxHp,
      floor: Math.max(1, Math.round(maxHp * 0.015)),   // he never reaches zero
      need: Math.min(10, 4 + tier),                     // hits needed to stop a charge
      chargeDur: Math.max(1.5, 2.6 - 0.2 * tier),
      idleDur: Math.max(2.4, 4.2 - 0.35 * tier),
      minionGap: Math.max(1.4, 3.2 - 0.4 * tier)
    };
  }

  const upgradeCost = (u, level) => Math.round(u.base * Math.pow(u.grow, level));

  window.Cfg = { UPGRADES, POWERS, GNOMES, PLANETS, ARENAS, LIMBS, stageInfo, bossStats, upgradeCost };
})();
