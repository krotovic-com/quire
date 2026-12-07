// epub.js lays a chapter out (and sizes its iframe to the column count) as soon as the iframe's load event fires.
// Web fonts that arrive later reflow the text and stretch the iframe while the page is already on screen.
// This view waits until the chapter's fonts are ready before letting epub.js measure it.
import IframeView from 'epubjs/src/managers/views/iframe';

const FONT_WAIT_MS = 1500;

export class FontReadyView extends IframeView {
  onLoad(event: Event, promise: unknown) {
    const doc = this.iframe?.contentDocument;
    if (!doc?.fonts) { super.onLoad(event, promise); return; }
    void doc.body?.offsetHeight; // lay out once so the fonts the text uses start loading
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      if (this.iframe) super.onLoad(event, promise);
    };
    void doc.fonts.ready.then(go, go);
    setTimeout(go, FONT_WAIT_MS);
  }
}
