const fs = require('fs');
const path = require('path');

// JSON-file store. Writes are serialized and atomic (temp file + rename).
class Store {
  constructor(file) {
    this.file = file;
    this.data = { monitors: [], checks: {}, incidents: [] };
    this.queue = Promise.resolve();
  }

  load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { monitors: d.monitors || [], checks: d.checks || {}, incidents: d.incidents || [] };
    } catch (e) {
      if (e.code !== 'ENOENT') {
        // Keep a corrupt file instead of silently overwriting it.
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
        console.error(`Data file unreadable (${e.message}); moved aside, starting empty.`);
      }
    }
    return this;
  }

  save() {
    const json = JSON.stringify(this.data);
    this.queue = this.queue.then(async () => {
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(tmp, json);
      await fs.promises.rename(tmp, this.file);
    }).catch((e) => console.error('Save failed:', e.message));
    return this.queue;
  }
}

module.exports = Store;
