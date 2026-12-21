// =============================================================================
//  electron/model-worker.js
//  Runs prepare-models.js in a background process so the app window stays
//  responsive, and reports progress lines back to electron/main.js.
// =============================================================================
import { prepareModels } from './prepare-models.js';

const send = (msg) => process.parentPort.postMessage(msg);

prepareModels({ log: (text) => send({ type: 'log', text }) })
  .then(() => send({ type: 'done' }))
  .catch((err) => send({ type: 'error', text: String(err?.stack || err) }));
