// The version is read from package.json at build time (the bundler inlines it), so the standalone binary, which has
// no package.json next to it, knows its version too.
import pkg from '../../package.json' with { type: 'json' };

// HF_MESIN_VERSI only for tests (an old version the web must ask to update).
export const VERSION: string = process.env.HF_MESIN_VERSI || pkg.version;
