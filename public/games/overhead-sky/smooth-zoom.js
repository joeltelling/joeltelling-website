/*!
 * SmoothZoom — continuous (fractional) map zoom for Leaflet, with no per-notch snapping and no animation queue.
 *
 * Why this exists. Leaflet's own zoom is "snap to a whole level, then run a CSS animation": every wheel notch or
 * trackpad-pinch tick starts a 250 ms animation, ticks that arrive during an animation are dropped or queued,
 * and every step ends with a re-layout (tiles, overlays, our canvas). On a trackpad that reads as stutter at each
 * zoom increment. Here the zoom value itself is animated, one small step per animation frame:
 *
 *   input (wheel / pinch / Safari gesture / buttons / keys / double click)
 *        -> target zoom (fractional, clamped)           accumulate, never queue
 *        -> every frame: zoom += (target - zoom) * (1 - e^(-dt/tau))      frame-rate independent easing
 *        -> map._move(centre', zoom)                    the point under the cursor stays under the cursor
 *
 * Every layer follows because they all listen to Leaflet's `zoom` event (tiles scale their levels, markers
 * re-position, the traffic canvas redraws synchronously): there is no CSS zoom animation to fall out of step with.
 * The gesture is bracketed by one `zoomstart/movestart` and one `zoomend/moveend`, so everything that waits for
 * "the view settled" (data refresh, URL hash, tile pruning) runs once per gesture, not once per tick.
 *
 * It uses three Leaflet internals that the library's own touch-pinch handler uses the same way (_moveStart, _move,
 * _moveEnd); Leaflet is vendored at a fixed version (1.9.4), so they cannot change under us.
 *
 * The pure functions (delta normalisation, easing) are UMD so Node can unit-test them.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SmoothZoom = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------------------------------ tuning
  var PINCH_PER_PX = 0.0144;     // zoom levels per wheel pixel for a trackpad pinch (ctrlKey + small fractional deltaY)
  var WHEEL_PER_PX = 0.0075;     // plain wheel: a 100 px mouse notch = 0.75 level; a trackpad two-finger scroll is per pixel
  var MAX_STEP = 1.2;            // one event never moves the target by more than this many levels
  var LINE_PX = 33;              // deltaMode 1 (Firefox mouse wheel: 3 lines per notch -> ~100 px)
  var PAGE_PX = 400;             // deltaMode 2
  var NOTCH_MIN_PX = 50;         // a plain wheel event this big is a mouse-wheel notch (trackpad scrolls arrive in small pieces)
  var TAU_PINCH = 45;            // ms: easing time constant. Trackpad events are already smooth: little extra lag
  var TAU_SCROLL = 60;
  var TAU_NOTCH = 95;            // a mouse notch is a jump: glide into it
  var TAU_BUTTON = 100;
  var END_IDLE_MS = 160;         // no input and no motion for this long = the gesture is over (one moveend)
  var EPS = 0.0008;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  /** deltaY in CSS pixels whatever the deltaMode. */
  function wheelPx(e) {
    var dy = e.deltaY || 0;
    return e.deltaMode === 1 ? dy * LINE_PX : e.deltaMode === 2 ? dy * PAGE_PX : dy;
  }

  /**
   * What a wheel event means for the zoom.
   *   kind 'pinch'   trackpad pinch (Chrome, Edge, Firefox: ctrlKey + wheel with small deltas)
   *   kind 'notch'   a mouse-wheel step (large pixel delta, or line/page mode)
   *   kind 'scroll'  trackpad two-finger scroll or a finely-stepped wheel: continuous, per pixel
   * dz is in zoom levels (positive = zoom in); scrolling "up" / pinching apart zooms in.
   */
  function wheelZoom(e) {
    var px = wheelPx(e), abs = Math.abs(px), kind, dz;
    var coarse = e.deltaMode !== 0 || abs >= NOTCH_MIN_PX;
    if (e.ctrlKey && !coarse) { kind = 'pinch'; dz = -px * PINCH_PER_PX; }
    else if (coarse) { kind = 'notch'; dz = -px * WHEEL_PER_PX; }
    else { kind = 'scroll'; dz = -px * WHEEL_PER_PX; }
    return { kind: kind, dz: clamp(dz, -MAX_STEP, MAX_STEP), tau: kind === 'pinch' ? TAU_PINCH : kind === 'notch' ? TAU_NOTCH : TAU_SCROLL };
  }

  /** One frame of exponential easing, independent of the frame rate. tau <= 0 means "no easing". */
  function easeStep(cur, target, dtMs, tau) {
    if (tau <= 0) return target;
    var next = cur + (target - cur) * (1 - Math.exp(-Math.min(dtMs, 80) / tau));
    return Math.abs(target - next) < EPS ? target : next;
  }

  /** Integer level for a button / key step: always lands on a whole level so a user can get back to crisp tiles. */
  function stepTarget(zoom, dir) {
    return dir > 0 ? Math.floor(zoom + 1e-6) + 1 : Math.ceil(zoom - 1e-6) - 1;
  }

  // ---------------------------------------------------------------------------------------- controller
  /**
   * SmoothZoom.create(map, { reducedMotion: () => boolean })
   * Returns { zoomBy(dz, pt, tau), zoomTo(z, pt, tau), step(dir, pt), cancel(), active(), state(), destroy() }.
   * It also makes map.setZoom / zoomIn / zoomOut / setZoomAround animate through the same path (unless the caller
   * passes {animate:false}), so Leaflet's keyboard, double-click and the app's buttons are all smooth.
   */
  function create(map, opts) {
    opts = opts || {};
    var L = window.L;
    var container = map.getContainer();
    var raf = 0, lastTs = 0, lastInput = 0;
    var running = false;            // a gesture is open (movestart fired, moveend pending)
    var cur = map.getZoom(), target = cur, tau = TAU_SCROLL;
    var anchor = null;              // { pt: L.Point (container), ll: L.LatLng }
    var touches = 0;                // fingers on the map: Leaflet's own pinch handles those, so ignore Safari's gesture events
    var gesture = null;             // Safari trackpad pinch: { startZoom }
    var orig = { setZoom: map.setZoom, zoomIn: map.zoomIn, zoomOut: map.zoomOut, setZoomAround: map.setZoomAround };

    function reduced() { return !!(opts.reducedMotion && opts.reducedMotion()); }
    function now() { return window.performance.now(); }
    function limits() { return [map.getMinZoom(), map.getMaxZoom()]; }
    function centerPt() { return map.getSize().divideBy(2); }

    function setAnchor(pt) {
      pt = pt || centerPt();
      // keep the geographic anchor while the pointer has not moved (re-deriving it every event would let the
      // map's whole-pixel origin rounding drift under the cursor)
      if (anchor && Math.abs(anchor.pt.x - pt.x) < 1 && Math.abs(anchor.pt.y - pt.y) < 1 && running) return;
      anchor = { pt: pt, ll: map.containerPointToLatLng(pt) };
    }

    function apply(z) {
      var size = map.getSize();
      var abs = map.project(anchor.ll, z);
      var c = map.unproject(abs.subtract(anchor.pt.subtract(size.divideBy(2))), z);
      map._move(c, z, { pinch: true, round: false });
    }

    function begin() {
      if (running) return;
      map._stop();
      cur = map.getZoom();
      running = true;
      lastTs = 0;
      container.classList.add('is-zooming');
      map._moveStart(true, false);
    }
    function end() {
      if (!running) return;
      running = false;
      if (raf) { window.cancelAnimationFrame(raf); raf = 0; }
      container.classList.remove('is-zooming');
      cur = map.getZoom(); target = cur;
      map._moveEnd(true);
    }
    /** Stop where we are (the user grabbed the map, or something else started moving it). */
    function cancel() {
      if (!running) { target = cur = map.getZoom(); return; }
      target = cur = map.getZoom();
      end();
    }

    function frame(ts) {
      raf = 0;
      if (!running) return;
      if (Math.abs(map.getZoom() - cur) > 1e-6) { cancel(); return; }          // someone else moved the map (flyTo, a reset): let go
      var dt = lastTs ? ts - lastTs : 16;
      lastTs = ts;
      var next = easeStep(cur, target, dt, reduced() ? 0 : tau);
      if (next !== cur) { apply(next); cur = next; }
      if (cur === target && now() - lastInput > END_IDLE_MS) { end(); return; }
      raf = window.requestAnimationFrame(frame);
    }
    function kick() {
      lastInput = now();
      begin();
      if (!raf) raf = window.requestAnimationFrame(frame);
    }

    // ---- public: relative / absolute targets -------------------------------------------------------
    function zoomTo(z, pt, tauMs) {
      var lim = limits();
      if (!running) cur = map.getZoom();
      if (map._animatingZoom) return;
      setAnchor(pt);
      target = clamp(z, lim[0], lim[1]);
      tau = tauMs == null ? TAU_BUTTON : tauMs;
      if (target === cur && !running) return;
      kick();
    }
    function zoomBy(dz, pt, tauMs) {
      if (!running) cur = map.getZoom();
      zoomTo((running ? target : cur) + dz, pt, tauMs);
    }
    function step(dir, pt) {
      var base = running ? target : map.getZoom();
      zoomTo(stepTarget(base, dir), pt, TAU_BUTTON);
    }

    // ---- wheel / trackpad pinch -------------------------------------------------------------------------
    function onWheel(e) {
      var w = wheelZoom(e);
      e.__szHandled = true;                                                     // tells the document-level guard not to zoom twice
      if (e.ctrlKey || e.deltaY || e.deltaX) e.preventDefault();               // also stops the browser's page zoom on ctrl+wheel
      if (!w.dz) return;
      if (!running) cur = map.getZoom();
      var lim = limits();
      setAnchor(map.mouseEventToContainerPoint(e));
      target = clamp((running ? target : cur) + w.dz, lim[0], lim[1]);
      tau = w.tau;
      if (target === cur && !running) return;
      kick();
    }

    // ---- Safari (macOS trackpad pinch arrives as gesture events, not as ctrl+wheel) ---------------------------
    function gesturePoint(e) {
      var r = container.getBoundingClientRect();
      return L.point((e.clientX == null ? r.left + r.width / 2 : e.clientX) - r.left, (e.clientY == null ? r.top + r.height / 2 : e.clientY) - r.top);
    }
    function onGestureStart(e) {
      if (touches) return;
      e.preventDefault();
      cur = running ? cur : map.getZoom();
      gesture = { startZoom: running ? target : cur };
      setAnchor(gesturePoint(e));
    }
    function onGestureChange(e) {
      if (touches || !gesture) return;
      e.preventDefault();
      var lim = limits();
      setAnchor(gesturePoint(e));
      target = clamp(gesture.startZoom + Math.log(e.scale) / Math.LN2, lim[0], lim[1]);
      tau = TAU_PINCH;
      kick();
    }
    function onGestureEnd(e) { if (gesture) { e.preventDefault(); gesture = null; } }

    // ---- hand over to the user ----------------------------------------------------------------------------
    function onTouchStart(e) { touches = e.touches ? e.touches.length : touches + 1; if (running) cancel(); }
    function onTouchEnd(e) { touches = e.touches ? e.touches.length : Math.max(0, touches - 1); }
    function onMouseDown() { if (running) cancel(); }

    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('mousedown', onMouseDown, true);
    container.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    container.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
    container.addEventListener('gesturestart', onGestureStart, { passive: false });
    container.addEventListener('gesturechange', onGestureChange, { passive: false });
    container.addEventListener('gestureend', onGestureEnd, { passive: false });

    // ---- route Leaflet's own zoom calls through the same path -----------------------------------------------
    function isInstant(o) { return o && o.animate === false; }
    map.setZoom = function (z, o) {
      if (isInstant(o) || !map._loaded) return orig.setZoom.call(map, z, o);
      zoomTo(z, null, TAU_BUTTON);
      return map;
    };
    map.zoomIn = function (delta, o) {
      if (isInstant(o)) return orig.zoomIn.call(map, delta, o);
      if (delta == null) step(1); else zoomBy(delta, null, TAU_BUTTON);
      return map;
    };
    map.zoomOut = function (delta, o) {
      if (isInstant(o)) return orig.zoomOut.call(map, delta, o);
      if (delta == null) step(-1); else zoomBy(-delta, null, TAU_BUTTON);
      return map;
    };
    map.setZoomAround = function (at, z, o) {
      if (isInstant(o) || !map._loaded) return orig.setZoomAround.call(map, at, z, o);
      var pt = at instanceof L.Point ? at : map.latLngToContainerPoint(at);
      zoomTo(z, pt, TAU_BUTTON);
      return map;
    };

    return {
      zoomBy: zoomBy, zoomTo: zoomTo, step: step, cancel: cancel,
      active: function () { return running; },
      state: function () { return { running: running, zoom: cur, target: target }; },
      destroy: function () {
        cancel();
        container.removeEventListener('wheel', onWheel, { passive: false });
        container.removeEventListener('mousedown', onMouseDown, true);
        container.removeEventListener('touchstart', onTouchStart, { capture: true });
        container.removeEventListener('touchend', onTouchEnd, { capture: true });
        container.removeEventListener('touchcancel', onTouchEnd, { capture: true });
        container.removeEventListener('gesturestart', onGestureStart);
        container.removeEventListener('gesturechange', onGestureChange);
        container.removeEventListener('gestureend', onGestureEnd);
        map.setZoom = orig.setZoom; map.zoomIn = orig.zoomIn; map.zoomOut = orig.zoomOut; map.setZoomAround = orig.setZoomAround;
      }
    };
  }

  /**
   * The browser must never zoom the PAGE: a trackpad pinch arrives as ctrl+wheel (Safari: gesture events) and, left
   * alone anywhere but the map, Chrome scales the whole layout (panel, search bar, dialogs, the ceiling view...).
   * Prevent it at the document. `forward(e)` (optional) says whether a pinch over this spot should zoom the map
   * instead (the panel, the buttons); `controller` is what SmoothZoom.create returned.
   * Returns a function that removes the listeners.
   */
  function guardPageZoom(doc, controller, forward) {
    function onWheel(e) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (controller && forward && !e.__szHandled && forward(e)) {
        var w = wheelZoom(e);
        if (w.dz) controller.zoomBy(w.dz, null, w.tau);
      }
    }
    function onGesture(e) { e.preventDefault(); }
    doc.addEventListener('wheel', onWheel, { passive: false });
    doc.addEventListener('gesturestart', onGesture, { passive: false });
    doc.addEventListener('gesturechange', onGesture, { passive: false });
    return function () {
      doc.removeEventListener('wheel', onWheel, { passive: false });
      doc.removeEventListener('gesturestart', onGesture, { passive: false });
      doc.removeEventListener('gesturechange', onGesture, { passive: false });
    };
  }

  /**
   * Leaflet's pinch handler ends with map._resetView(), which fires viewprereset: every tile layer throws all its
   * tiles away and reloads them (a blank map for a moment after every pinch). We finish where the fingers left the
   * view instead. (zoomSnap is 0, so there is nothing to snap to.)
   */
  function patchTouchEnd(L) {
    var TZ = L && L.Map && L.Map.TouchZoom;
    if (!TZ || TZ.prototype._smoothEnd) return;
    TZ.prototype._smoothEnd = true;
    TZ.prototype._onTouchEnd = function () {
      if (!this._moved || !this._zooming) { this._zooming = false; return; }
      this._zooming = false;
      L.Util.cancelAnimFrame(this._animRequest);
      L.DomEvent.off(document, 'touchmove', this._onTouchMove, this).off(document, 'touchend touchcancel', this._onTouchEnd, this);
      var map = this._map;
      // the last queued frame may not have run yet: apply the final pinch state, then close the gesture
      map._move(this._center, map._limitZoom(this._zoom), { pinch: true, round: false });
      map._moveEnd(true);
    };
  }

  return {
    PINCH_PER_PX: PINCH_PER_PX, WHEEL_PER_PX: WHEEL_PER_PX, MAX_STEP: MAX_STEP, END_IDLE_MS: END_IDLE_MS,
    wheelPx: wheelPx, wheelZoom: wheelZoom, easeStep: easeStep, stepTarget: stepTarget,
    create: create, patchTouchEnd: patchTouchEnd, guardPageZoom: guardPageZoom
  };
});
