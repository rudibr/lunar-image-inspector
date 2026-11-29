// Low-precision lunar ephemeris (Meeus, Astronomical Algorithms ch. 25, 47, 53).
// Returns sub-earth point (optical libration) and sub-solar point in selenographic coords.
const Ephem = (() => {
  const R = Math.PI / 180, d2r = x => x * R, r2d = x => x / R;
  const n360 = x => ((x % 360) + 360) % 360;
  const L = [[0,0,1,0,6288774,-20905355],[2,0,-1,0,1274027,-3699111],[2,0,0,0,658314,-2955968],[0,0,2,0,213618,-569925],[0,1,0,0,-185116,48888],[0,0,0,2,-114332,-3149],[2,0,-2,0,58793,246158],[2,-1,-1,0,57066,-152138],[2,0,1,0,53322,-170733],[2,-1,0,0,45758,-204586],[0,1,-1,0,-40923,-129620],[1,0,0,0,-34720,108743],[0,1,1,0,-30383,104755],[2,0,0,-2,15327,10321],[0,0,1,2,-12528,0],[0,0,1,-2,10980,79661],[4,0,-1,0,10675,-34782],[0,0,3,0,10034,-23210],[4,0,-2,0,8548,-21636],[2,1,-1,0,-7888,24208],[2,1,0,0,-6766,30824],[1,0,-1,0,-5163,-8379],[1,1,0,0,4987,-16675],[2,-1,1,0,4036,-12831],[2,0,2,0,3994,-10445],[4,0,0,0,3861,-11650],[2,0,-3,0,3665,14403],[0,1,-2,0,-2689,-7003],[2,-1,-2,0,2390,10056],[1,0,1,0,-2348,6322],[2,-2,0,0,2236,-9884]];
  const B = [[0,0,0,1,5128122],[0,0,1,1,280602],[0,0,1,-1,277693],[2,0,0,-1,173237],[2,0,-1,1,55413],[2,0,-1,-1,46271],[2,0,0,1,32573],[0,0,2,1,17198],[2,0,1,-1,9266],[0,0,2,-1,8822],[2,-1,0,-1,8216],[2,0,-2,-1,4324],[2,0,1,1,4200],[2,1,0,-1,-3359],[2,-1,-1,1,2463],[2,-1,0,1,2211],[2,-1,-1,-1,2065]];
  function jd(date) { return date.getTime() / 86400000 + 2440587.5 + 69.2 / 86400; } // ~TD
  function moon(T) {
    const Lp = n360(218.3164477 + 481267.88123421 * T), D = n360(297.8501921 + 445267.1114034 * T),
      M = n360(357.5291092 + 35999.0502909 * T), Mp = n360(134.9633964 + 477198.8675055 * T),
      F = n360(93.2720950 + 483202.0175233 * T), A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.29 * T,
      A3 = 313.45 + 481266.484 * T, E = 1 - 0.002516 * T;
    let sl = 0, sr = 0, sb = 0;
    for (const [d, m, mp, f, cl, cr] of L) {
      const a = d2r(d * D + m * M + mp * Mp + f * F), e = Math.abs(m) === 1 ? E : Math.abs(m) === 2 ? E * E : 1;
      sl += cl * e * Math.sin(a); sr += cr * e * Math.cos(a);
    }
    for (const [d, m, mp, f, cb] of B) {
      const a = d2r(d * D + m * M + mp * Mp + f * F), e = Math.abs(m) === 1 ? E : 1;
      sb += cb * e * Math.sin(a);
    }
    sl += 3958 * Math.sin(d2r(A1)) + 1962 * Math.sin(d2r(Lp - F)) + 318 * Math.sin(d2r(A2));
    sb += -2235 * Math.sin(d2r(Lp)) + 382 * Math.sin(d2r(A3)) + 175 * Math.sin(d2r(A1 - F)) + 175 * Math.sin(d2r(A1 + F)) + 127 * Math.sin(d2r(Lp - Mp)) - 115 * Math.sin(d2r(Lp + Mp));
    return { lon: n360(Lp + sl / 1e6), lat: sb / 1e6, dist: 385000.56 + sr / 1000, F };
  }
  function sun(T) {
    const L0 = 280.46646 + 36000.76983 * T, M = 357.52911 + 35999.05029 * T, e = 0.016708634 - 0.000042037 * T;
    const C = (1.914602 - 0.004817 * T) * Math.sin(d2r(M)) + (0.019993 - 0.000101 * T) * Math.sin(d2r(2 * M)) + 0.000289 * Math.sin(d2r(3 * M));
    const v = M + C, Rau = 1.000001018 * (1 - e * e) / (1 + e * Math.cos(d2r(v)));
    const Om = 125.04 - 1934.136 * T;
    return { lon: n360(L0 + C - 0.00569 - 0.00478 * Math.sin(d2r(Om))), dist: Rau * 149597870.7 };
  }
  function selen(lam, bet, T, F) {
    const I = d2r(1.54242), Om = 125.0445479 - 1934.1362891 * T, W = d2r(lam - Om), b = d2r(bet);
    const A = Math.atan2(Math.sin(W) * Math.cos(b) * Math.cos(I) - Math.sin(b) * Math.sin(I), Math.cos(W) * Math.cos(b));
    let l = r2d(A) - F; l = ((l + 180) % 360 + 360) % 360 - 180;
    const bb = r2d(Math.asin(-Math.sin(W) * Math.cos(b) * Math.sin(I) - Math.sin(b) * Math.cos(I)));
    return { lon: l, lat: bb };
  }
  function compute(date) {
    const T = (jd(date) - 2451545) / 36525, m = moon(T), s = sun(T);
    const earth = selen(m.lon, m.lat, T, m.F);
    const k = m.dist / s.dist;
    const lamH = s.lon + 180 + k * 57.296 * Math.cos(d2r(m.lat)) * Math.sin(d2r(s.lon - m.lon));
    const sunP = selen(lamH, k * m.lat, T, m.F);
    // phase angle (Sun-Moon-Earth)
    const elong = Math.acos(Math.cos(d2r(m.lat)) * Math.cos(d2r(m.lon - s.lon)));
    const phase = Math.atan2(s.dist * Math.sin(elong), m.dist - s.dist * Math.cos(elong));
    return { earth, sun: sunP, colongitude: n360(90 - sunP.lon), illum: (1 + Math.cos(phase)) / 2, moonEcl: m };
  }
  return { compute };
})();
if (typeof module !== 'undefined') module.exports = Ephem;
