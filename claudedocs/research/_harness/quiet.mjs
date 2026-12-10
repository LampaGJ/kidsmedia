// @pocTriage: shared silence for the Playwright WebKit harnesses (claudedocs/research/*/*.mjs): they load the real app, so its UI sounds (Web Audio, web/sfx.js) and any real video or audio element would come out of the Mac's speakers. This only wraps the page's own audio calls inside the test browser; the app's sound code and its pref are untouched, and nothing is done to the system volume. Usage: import { quiet, quietStats } from '../_harness/quiet.mjs'; const ctx = await browser.newContext(...); await quiet(ctx);
const INIT = () => {
  const stats = { blockedConnects: 0, mutedPlays: 0, spokenPrompts: 0 };
  Object.defineProperty(window, '__quietStats', { value: stats });
  // (a) Web Audio: a connect to the speakers (an AudioDestinationNode) does nothing and returns the target, as connect does; the graph, start() calls and spies still work
  if (typeof AudioNode !== 'undefined') {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
      if (typeof AudioDestinationNode !== 'undefined' && target instanceof AudioDestinationNode) { stats.blockedConnects++; return target; }
      return connect.call(this, target, ...rest);
    };
  }
  // (b) audio and video elements: muted, volume 0 before every play, and new elements start muted
  if (typeof HTMLMediaElement !== 'undefined') {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...a) { try { this.muted = true; this.volume = 0; } catch { /* read-only on some elements: the muted attribute below covers it */ } stats.mutedPlays++; return play.apply(this, a); };
    const create = Document.prototype.createElement;
    Document.prototype.createElement = function (...a) { const e = create.apply(this, a); if (e instanceof HTMLMediaElement) { try { e.muted = true; e.volume = 0; } catch { /* ignore */ } } return e; };
    const NativeAudio = window.Audio;
    if (NativeAudio) { window.Audio = function (...a) { const e = new NativeAudio(...a); try { e.muted = true; e.volume = 0; } catch { /* ignore */ } return e; }; window.Audio.prototype = NativeAudio.prototype; }
  }
  // (c) the spoken prompt
  if (typeof speechSynthesis !== 'undefined') { try { speechSynthesis.speak = () => { stats.spokenPrompts++; }; } catch { /* ignore */ } }
  window.__quiet = true;
};
/** Make every page of this context silent, and fail the run loudly (exit 97) if a page loads without the wrapper installed. */
export async function quiet(context) {
  await context.addInitScript(INIT);
  context.on('page', (page) => {
    page.on('load', async () => {
      let ok = false;
      try { ok = (await page.evaluate(() => window.__quiet === true)) === true; } catch { ok = false; }
      if (!ok) { console.error('QUIET WRAPPER NOT INSTALLED on ' + page.url() + ': refusing to run loud'); process.exit(97); }
    });
  });
}
/** What the wrapper swallowed on this page so far: { blockedConnects, mutedPlays, spokenPrompts }, and that it was active. */
export async function quietStats(page) { return page.evaluate(() => ({ active: window.__quiet === true, ...window.__quietStats })); }
