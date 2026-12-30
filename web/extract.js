// Used only inside the Android app, by Extractor.java.
function sendSource() { Extract.source(Stash.sourceFor(Extract.url())); }
function sendResult() {
  let out;
  try { out = Stash.parseSource(Extract.url(), Extract.text(), Extract.finalUrl()) || {}; } catch (e) { out = { error: 'The page could not be read.' }; }
  Extract.result(JSON.stringify(out));
}
Extract.ready();
