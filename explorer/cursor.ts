/**
 * Synthetic mouse cursor for the Bloodhound Stagehand agent.
 *
 * Injects a realistic OS-style arrow pointer INTO the Browserbase page so the
 * agent's clicks become visible: a clean glide to each target, then a click
 * ripple — in BOTH the live view (a real-pixel CDP screencast) and the recorded
 * replay (the cursor is a real DOM node, so it is captured either way).
 *
 * Why in-page rather than a dashboard overlay: the dashboard shows the session
 * as a cross-origin <iframe>, so a DOM cursor floated over it in the parent app
 * can't align to real buttons and would never appear in the replay. The cursor
 * has to live where the action lives. We rely ONLY on `page.evaluate` — the one
 * Stagehand-V3 page capability this codebase already exercises live (including
 * async evaluates whose returned promise is awaited; see stagehand-run.ts).
 *
 * Contract: PURELY COSMETIC. Every exported call swallows its own errors so a
 * cursor glitch can never break the agent run or the deterministic oracle. The
 * page argument is typed `any` on purpose — the V3 page is not a Playwright Page
 * and we don't want to fight its type surface for a decorative feature.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The in-page runtime. Serialized via Function.prototype.toString() and run
 * inside the browser, so it must be fully self-contained: it may reference only
 * browser globals (window, document, Math, setTimeout, requestAnimationFrame,
 * XPathResult), never any Node-side identifier. Idempotent — safe to re-run on
 * every action, which is also how it survives a frame/navigation (a fresh
 * document has no __bhCursorInstalled flag, so it simply re-installs).
 */
function bhCursorRuntime(): void {
  var w = window as any;
  if (w.__bhCursorInstalled) {
    if (w.__bhCursor && w.__bhCursor.ensure) w.__bhCursor.ensure();
    return;
  }
  w.__bhCursorInstalled = true;

  var ID = "__bh_cursor_root";
  var HOTSPOT_X = 4; // arrow tip x within the 24x24 box
  var HOTSPOT_Y = 2; // arrow tip y within the 24x24 box
  var INIT_X = 64;
  var INIT_Y = 72;

  function makeEl(): any {
    var el = document.createElement("div");
    el.id = ID;
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = [
      "position:fixed",
      "left:0",
      "top:0",
      "width:24px",
      "height:24px",
      "z-index:2147483647",
      "pointer-events:none",
      "will-change:transform",
      "transform:translate(" +
        (INIT_X - HOTSPOT_X) +
        "px," +
        (INIT_Y - HOTSPOT_Y) +
        "px)",
      "transition:transform 600ms cubic-bezier(0.22,0.61,0.36,1)",
    ].join(";");
    // Classic arrow pointer: dark fill, white outline, soft shadow for legibility
    // on any background — reads as a normal OS cursor.
    el.innerHTML =
      '<svg width="24" height="24" viewBox="0 0 24 24" ' +
      'style="display:block;transition:transform 110ms ease-out;' +
      'filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45))">' +
      '<path d="M4 2 L4 19 L8.5 14.8 L11.5 21 L14 19.9 L11 13.8 L17 13.8 Z" ' +
      'fill="#141414" stroke="#ffffff" stroke-width="1.3" ' +
      'stroke-linejoin="round" stroke-linecap="round"/>' +
      "</svg>";
    return el;
  }

  var root = makeEl();

  function mount(): void {
    if (!document.body) return;
    var existing = document.getElementById(ID);
    if (existing) {
      root = existing;
      return;
    }
    document.body.appendChild(root);
  }
  mount();
  // Self-heal: re-attach if a re-render or route change drops the node.
  setInterval(mount, 800);

  var curX = INIT_X;
  var curY = INIT_Y;

  function dist(ax: number, ay: number, bx: number, by: number): number {
    var dx = ax - bx;
    var dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function durationFor(x: number, y: number): number {
    // Clean, distance-aware glide: longer travel takes a bit longer, clamped so
    // it never crawls or teleports.
    return Math.max(380, Math.min(950, 300 + dist(curX, curY, x, y) * 0.6));
  }

  function glideTo(x: number, y: number): Promise<void> {
    mount();
    var dur = durationFor(x, y);
    curX = x;
    curY = y;
    root.style.transition =
      "transform " + dur + "ms cubic-bezier(0.22,0.61,0.36,1)";
    root.style.transform =
      "translate(" + (x - HOTSPOT_X) + "px," + (y - HOTSPOT_Y) + "px)";
    return new Promise(function (res) {
      setTimeout(res, dur + 40);
    });
  }

  function press(): void {
    var svg = root.firstChild as any;
    if (!svg || !svg.style) return;
    svg.style.transform = "scale(0.82)";
    setTimeout(function () {
      if (svg && svg.style) svg.style.transform = "scale(1)";
    }, 120);
  }

  function ripple(): void {
    var r = document.createElement("div");
    r.style.cssText = [
      "position:fixed",
      "left:" + (curX - 6) + "px",
      "top:" + (curY - 6) + "px",
      "width:12px",
      "height:12px",
      "border-radius:50%",
      "border:2px solid rgba(20,20,20,0.55)",
      "box-shadow:0 0 0 1px rgba(255,255,255,0.5)",
      "z-index:2147483646",
      "pointer-events:none",
      "opacity:0.9",
      "transform:scale(0.4)",
      "transition:transform 380ms ease-out,opacity 380ms ease-out",
    ].join(";");
    if (!document.body) return;
    document.body.appendChild(r);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        r.style.transform = "scale(3.0)";
        r.style.opacity = "0";
      });
    });
    setTimeout(function () {
      if (r.parentNode) r.parentNode.removeChild(r);
    }, 460);
  }

  function resolveEl(sel: string): any {
    if (!sel) return null;
    var s = sel;
    if (s.indexOf("xpath=") === 0) s = s.slice(6);
    var looksXpath =
      s.charAt(0) === "/" || s.charAt(0) === "(" || s.indexOf("//") === 0;
    if (looksXpath) {
      try {
        var rr = document.evaluate(
          s,
          document,
          null,
          XPathResult.FIRST_ORDERED_NODE_TYPE,
          null,
        );
        return rr.singleNodeValue;
      } catch (e) {
        return null;
      }
    }
    try {
      return document.querySelector(sel);
    } catch (e) {
      return null;
    }
  }

  function centerOf(el: any): { x: number; y: number } {
    var rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  w.__bhCursor = {
    ensure: mount,
    // Glide only — used before a Stagehand act() that performs the real click.
    glideToSelector: function (sel: string): Promise<void> {
      var el = resolveEl(sel);
      if (!el) return Promise.resolve();
      try {
        el.scrollIntoView({ block: "center", inline: "center" });
      } catch (e) {
        /* ignore */
      }
      return new Promise(function (res) {
        setTimeout(function () {
          var c = centerOf(el);
          glideTo(c.x, c.y).then(function () {
            res();
          });
        }, 220); // let scrollIntoView settle before measuring
      });
    },
    // Play the click feedback at the cursor's current position (ripple + press).
    clickFx: function (): Promise<void> {
      press();
      ripple();
      return new Promise(function (res) {
        setTimeout(res, 140);
      });
    },
    // Glide + feedback + (optionally) perform the real DOM click. Used by the
    // deterministic fallback path, where the agent itself does the clicking.
    pointAndClick: function (sel: string, performClick: boolean): Promise<void> {
      var el = resolveEl(sel);
      if (!el) return Promise.resolve();
      try {
        el.scrollIntoView({ block: "center", inline: "center" });
      } catch (e) {
        /* ignore */
      }
      return new Promise(function (res) {
        setTimeout(function () {
          var c = centerOf(el);
          glideTo(c.x, c.y).then(function () {
            press();
            ripple();
            if (performClick) {
              try {
                el.click();
              } catch (e) {
                /* ignore */
              }
            }
            setTimeout(res, 160);
          });
        }, 220);
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Node-side wrappers. All best-effort: a thrown cursor error is logged and
// swallowed so the agent run and oracle proceed untouched.
// ---------------------------------------------------------------------------

/** Inject (or re-arm) the in-page cursor runtime. Idempotent. */
export async function installCursor(page: any): Promise<void> {
  try {
    await page.evaluate(bhCursorRuntime);
  } catch (err) {
    console.warn("[cursor] install skipped: " + String(err));
  }
}

/** Glide the cursor to a target. Use before a Stagehand act() that clicks. */
export async function cursorGlide(page: any, selector: string): Promise<void> {
  try {
    await page.evaluate(bhCursorRuntime); // re-arm (cheap; survives navigations)
    await page.evaluate(function (sel: string) {
      var w = window as any;
      if (w.__bhCursor && w.__bhCursor.glideToSelector) {
        return w.__bhCursor.glideToSelector(sel);
      }
      return undefined;
    }, selector);
  } catch (err) {
    console.warn("[cursor] glide skipped (" + selector + "): " + String(err));
  }
}

/** Play the click ripple/press at the cursor's current spot (after a real click). */
export async function cursorClickFx(page: any): Promise<void> {
  try {
    await page.evaluate(function () {
      var w = window as any;
      if (w.__bhCursor && w.__bhCursor.clickFx) return w.__bhCursor.clickFx();
      return undefined;
    });
  } catch (err) {
    console.warn("[cursor] clickFx skipped: " + String(err));
  }
}

/**
 * Glide to a target, play the feedback, and (when performClick) perform the real
 * DOM click. Use on the deterministic fallback path.
 */
export async function cursorPointAndClick(
  page: any,
  selector: string,
  performClick = false,
): Promise<void> {
  try {
    await page.evaluate(bhCursorRuntime); // re-arm
    await page.evaluate(
      function (args: { sel: string; click: boolean }) {
        var w = window as any;
        if (w.__bhCursor && w.__bhCursor.pointAndClick) {
          return w.__bhCursor.pointAndClick(args.sel, args.click);
        }
        return undefined;
      },
      { sel: selector, click: performClick },
    );
  } catch (err) {
    console.warn(
      "[cursor] pointAndClick skipped (" + selector + "): " + String(err),
    );
  }
}
