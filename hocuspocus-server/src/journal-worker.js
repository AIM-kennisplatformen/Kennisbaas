import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

mkdirSync(dirname(workerData.path), { recursive: true });
const db = new DatabaseSync(workerData.path);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS journal_meta (version INTEGER NOT NULL);
  INSERT INTO journal_meta SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM journal_meta);
  CREATE TABLE IF NOT EXISTS streams (
    kb_id TEXT NOT NULL, data_epoch TEXT NOT NULL, slug TEXT NOT NULL,
    accepted_sequence INTEGER NOT NULL, applied_sequence INTEGER NOT NULL,
    accepted_at TEXT, retired_sequence INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kb_id, data_epoch)
  );
  CREATE TABLE IF NOT EXISTS batches (
    kb_id TEXT NOT NULL, data_epoch TEXT NOT NULL, sequence INTEGER NOT NULL,
    batch_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, bytes INTEGER NOT NULL,
    accepted_at TEXT NOT NULL, payload_hash TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (kb_id, data_epoch, sequence)
  );
  CREATE TABLE IF NOT EXISTS maintenance (
    ownership_id TEXT PRIMARY KEY, kb_id TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS released_maintenance (
    ownership_id TEXT PRIMARY KEY, kb_id TEXT NOT NULL, slug TEXT NOT NULL
  );`);
function rollbackAndThrow(error) {
  try {
    db.exec('ROLLBACK');
  } catch (rollbackError) {
    // SQLITE_FULL can abort the transaction before an explicit rollback.
    error.cause = rollbackError;
  }
  throw error;
}
const payloadHash = (payload) => createHash('sha256').update(payload).digest('hex');
const schemaVersion = db.prepare('SELECT version FROM journal_meta').get().version;
if (schemaVersion === 1) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(streams)').all().some((column) => column.name === 'retired_sequence')) {
      db.exec('ALTER TABLE streams ADD COLUMN retired_sequence INTEGER NOT NULL DEFAULT 0');
    }
    if (!db.prepare('PRAGMA table_info(batches)').all().some((column) => column.name === 'payload_hash')) {
      db.exec("ALTER TABLE batches ADD COLUMN payload_hash TEXT NOT NULL DEFAULT ''");
    }
    const updateHash = db.prepare('UPDATE batches SET payload_hash=? WHERE batch_id=?');
    for (const row of db.prepare("SELECT batch_id,payload FROM batches WHERE payload_hash=''").iterate()) {
      updateHash.run(payloadHash(row.payload), row.batch_id);
    }
    db.exec('UPDATE journal_meta SET version=2; COMMIT');
  } catch (error) { rollbackAndThrow(error); }
} else if (schemaVersion !== 2) {
  throw new Error('Unsupported journal schema version');
}
const streamQuery = db.prepare('SELECT * FROM streams WHERE kb_id=? AND data_epoch=?');
const tailQuery = db.prepare('SELECT payload FROM batches WHERE kb_id=? AND data_epoch=? AND sequence>? ORDER BY sequence');
const retirementPayloads = db.prepare("SELECT payload FROM batches WHERE kb_id=? AND data_epoch=? AND sequence<=? AND payload<>''");
const CONTENT_FIELDS = ['concepts', 'arrows', 'wikis', 'deleted_concepts', 'deleted_arrows'];

function semanticFormat(value, allowUnversioned = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid semantic batch');
  const version = allowUnversioned && value.format_version === undefined ? 1 : value.format_version;
  if (version !== 1 && version !== 2 && version !== 3) throw new Error('Unsupported semantic batch format');
  if (version === 1 && Object.hasOwn(value, 'actions')) throw new Error('Legacy semantic batches cannot contain actions');
  if (version < 3 && Object.hasOwn(value, 'inputs')) throw new Error('Ordered inputs require semantic format 3');
  if (version === 2 && !Array.isArray(value.actions)) throw new Error('Semantic format 2 requires ordered actions');
  if (version === 3 && (Object.hasOwn(value, 'actions') || !Array.isArray(value.inputs))) {
    throw new Error('Semantic format 3 requires ordered inputs instead of actions');
  }
  return version;
}

function validateContentCollections(value) {
  for (const field of CONTENT_FIELDS) {
    if (!Array.isArray(value[field])) throw new Error(`Semantic batch ${field} must be an array`);
  }
}

function parseStoredBatch(payload) {
  const batch = JSON.parse(payload);
  semanticFormat(batch);
  validateContentCollections(batch);
  return batch;
}
const recoveryPins = new Map();

function retirePayloads(stream) {
  if ((recoveryPins.get(stream.slug) ?? 0) > 0 || stream.applied_sequence <= stream.retired_sequence) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of retirementPayloads.iterate(stream.kb_id, stream.data_epoch, stream.applied_sequence)) {
      parseStoredBatch(row.payload);
    }
    db.prepare("UPDATE batches SET payload='',bytes=0 WHERE kb_id=? AND data_epoch=? AND sequence<=? AND payload<>''")
      .run(stream.kb_id, stream.data_epoch, stream.applied_sequence);
    db.prepare('UPDATE streams SET retired_sequence=? WHERE kb_id=? AND data_epoch=?')
      .run(stream.applied_sequence, stream.kb_id, stream.data_epoch);
    db.exec('COMMIT');
  } catch (error) { rollbackAndThrow(error); }
}

function receipt(stream, batch = null) {
  return {
    kb_id: stream.kb_id, data_epoch: stream.data_epoch,
    accepted_sequence: stream.accepted_sequence, applied_sequence: stream.applied_sequence,
    retired_sequence: stream.retired_sequence,
    batch_id: batch?.batch_id ?? null, accepted_at: batch?.accepted_at ?? stream.accepted_at,
  };
}
function ensureStream(slug, checkpoint) {
  if (!checkpoint?.kb_id || !checkpoint?.data_epoch || !Number.isSafeInteger(checkpoint.applied_sequence) || checkpoint.applied_sequence < 0) {
    throw new Error('A valid persistent stream checkpoint is required');
  }
  db.prepare(`INSERT INTO streams (kb_id,data_epoch,slug,accepted_sequence,applied_sequence) VALUES (?,?,?,?,?)
    ON CONFLICT(kb_id,data_epoch) DO UPDATE SET slug=excluded.slug,
    accepted_sequence=MAX(streams.accepted_sequence,excluded.accepted_sequence),
    applied_sequence=MAX(streams.applied_sequence,excluded.applied_sequence)`)
    .run(checkpoint.kb_id, checkpoint.data_epoch, slug, checkpoint.applied_sequence, checkpoint.applied_sequence);
  return streamQuery.get(checkpoint.kb_id, checkpoint.data_epoch);
}

function assertNotMaintained(slug, kbId) {
  if (db.prepare('SELECT ownership_id FROM maintenance WHERE slug=? OR kb_id=?').get(slug, kbId ?? null)) {
    throw new Error('Knowledgebase maintenance owns this stream');
  }
}

function execute(op, args) {
  switch (op) {
    case 'append': {
      const { slug, checkpoint, changes, batchId } = args;
      assertNotMaintained(slug, checkpoint.kb_id);
      const started = performance.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        const stream = ensureStream(slug, checkpoint);
        const version = semanticFormat(changes, true);
        const normalized = {
          format_version: version, kb_id: stream.kb_id, data_epoch: stream.data_epoch,
          batch_id: batchId, concepts: changes.concepts ?? [], arrows: changes.arrows ?? [],
          wikis: changes.wikis ?? [], deleted_concepts: changes.deleted_concepts ?? [],
          deleted_arrows: changes.deleted_arrows ?? [],
        };
        if (version === 2) normalized.actions = changes.actions;
        // Append new metadata without changing legacy property order or hashes.
        if (version === 3) normalized.inputs = changes.inputs;
        validateContentCollections(normalized);
        const previous = db.prepare('SELECT * FROM batches WHERE batch_id=?').get(batchId);
        if (previous) {
          if (payloadHash(JSON.stringify({ ...normalized, sequence: previous.sequence })) !== previous.payload_hash) {
            throw new Error('Immutable batch ID conflict');
          }
          db.exec('COMMIT');
          return { ...receipt(stream, previous), append_ms: performance.now() - started };
        }
        const hasChanges = CONTENT_FIELDS.some((key) => normalized[key].length > 0)
          || (version === 2 && normalized.actions.length > 0)
          || (version === 3 && normalized.inputs.length > 0);
        if (!hasChanges) {
          db.exec('COMMIT');
          return { ...receipt(stream), append_ms: performance.now() - started };
        }
        const sequence = stream.accepted_sequence + 1;
        const serializationStarted = performance.now();
        const payload = JSON.stringify({ ...normalized, sequence });
        const bytes = Buffer.byteLength(payload);
        const serializationMs = performance.now() - serializationStarted;
        const pending = db.prepare(`SELECT COALESCE(SUM(b.bytes),0) AS bytes FROM streams s
          CROSS JOIN batches b WHERE b.kb_id=s.kb_id AND b.data_epoch=s.data_epoch
          AND b.sequence>s.applied_sequence`).get().bytes;
        if (pending + bytes > workerData.maxPendingBytes) throw new Error('Journal pending capacity exceeded');
        const acceptedAt = new Date().toISOString();
        db.prepare(`INSERT INTO batches (kb_id,data_epoch,sequence,batch_id,payload,bytes,accepted_at,payload_hash)
          VALUES (?,?,?,?,?,?,?,?)`).run(stream.kb_id, stream.data_epoch, sequence, batchId, payload, bytes, acceptedAt, payloadHash(payload));
        db.prepare('UPDATE streams SET accepted_sequence=?, accepted_at=? WHERE kb_id=? AND data_epoch=?').run(sequence, acceptedAt, stream.kb_id, stream.data_epoch);
        const commitStarted = performance.now();
        db.exec('COMMIT');
        return {
          ...receipt({ ...stream, accepted_sequence: sequence, accepted_at: acceptedAt }, { batch_id: batchId, accepted_at: acceptedAt }),
          append_ms: performance.now() - started,
          serialization_ms: serializationMs,
          commit_ms: performance.now() - commitStarted,
        };
      } catch (error) {
        rollbackAndThrow(error);
      }
    }
    case 'recover': {
      assertNotMaintained(args.slug, args.checkpoint.kb_id);
      const stream = ensureStream(args.slug, args.checkpoint);
      if (args.checkpoint.applied_sequence < stream.retired_sequence) {
        throw new Error('TypeDB snapshot predates the retired journal checkpoint');
      }
      return { ...receipt(stream), tail: tailQuery.all(stream.kb_id, stream.data_epoch, args.checkpoint.applied_sequence).map((row) => parseStoredBatch(row.payload)) };
    }
    case 'status': {
      if (args.slug !== undefined) assertNotMaintained(args.slug, args.kb_id);
      const stream = streamQuery.get(args.kb_id, args.data_epoch);
      if (!stream) {
        if (args.allowMissing === true && typeof args.slug === 'string') {
          if (db.prepare('SELECT 1 FROM streams WHERE kb_id=? OR slug=?').get(args.kb_id, args.slug)) {
            throw Object.assign(new Error('Journal identity does not match the retention checkpoint'), { code: 'CHECKPOINT_MISMATCH' });
          }
          return null;
        }
        throw new Error('Unknown journal stream');
      }
      if (args.slug !== undefined && stream.slug !== args.slug) {
        throw Object.assign(new Error('Journal knowledgebase slug does not match'), { code: 'CHECKPOINT_MISMATCH' });
      }
      return receipt(stream);
    }
    case 'pending':
      return db.prepare('SELECT * FROM streams WHERE accepted_sequence>applied_sequence').all();
    case 'next': {
      const stream = streamQuery.get(args.kb_id, args.data_epoch);
      const row = db.prepare('SELECT payload, accepted_at FROM batches WHERE kb_id=? AND data_epoch=? AND sequence=?')
        .get(args.kb_id, args.data_epoch, stream.applied_sequence + 1);
      return row ? { slug: stream.slug, batch: parseStoredBatch(row.payload), accepted_at: row.accepted_at } : null;
    }
    case 'applied': {
      const { checkpoint } = args;
      const stream = streamQuery.get(checkpoint.kb_id, checkpoint.data_epoch);
      if (!stream || checkpoint.applied_sequence > stream.accepted_sequence) throw new Error('Invalid TypeDB applied checkpoint');
      db.prepare('UPDATE streams SET applied_sequence=MAX(applied_sequence,?) WHERE kb_id=? AND data_epoch=?')
        .run(checkpoint.applied_sequence, checkpoint.kb_id, checkpoint.data_epoch);
      retirePayloads(streamQuery.get(checkpoint.kb_id, checkpoint.data_epoch));
      return receipt(streamQuery.get(checkpoint.kb_id, checkpoint.data_epoch));
    }
    case 'pin':
      assertNotMaintained(args.slug);
      recoveryPins.set(args.slug, (recoveryPins.get(args.slug) ?? 0) + 1);
      return null;
    case 'unpin': {
      const pins = recoveryPins.get(args.slug);
      if (!pins) throw new Error('Unknown recovery pin');
      if (pins > 1) recoveryPins.set(args.slug, pins - 1);
      else {
        recoveryPins.delete(args.slug);
        for (const stream of db.prepare('SELECT * FROM streams WHERE slug=?').all(args.slug)) retirePayloads(stream);
      }
      return null;
    }
    case 'leases':
      return db.prepare('SELECT * FROM maintenance').all();
    case 'acquire': {
      const released = db.prepare('SELECT * FROM released_maintenance WHERE ownership_id=?').get(args.ownership_id);
      if (released) throw Object.assign(new Error('Maintenance ownership was released or cancelled'), { code: 'OWNERSHIP_RELEASED' });
      const lease = db.prepare('SELECT * FROM maintenance WHERE ownership_id=?').get(args.ownership_id);
      if (lease) {
        if (lease.kb_id !== args.kb_id || lease.slug !== args.slug) {
          throw Object.assign(new Error('Invalid maintenance ownership'), { code: 'OWNERSHIP_CONFLICT' });
        }
        return { ownership_id: lease.ownership_id };
      }
      if (db.prepare('SELECT ownership_id FROM maintenance WHERE slug=? OR kb_id=?').get(args.slug, args.kb_id)) {
        throw Object.assign(new Error('Knowledgebase maintenance owns this stream'), { code: 'OWNERSHIP_CONFLICT' });
      }
      db.prepare('INSERT INTO maintenance VALUES (?,?,?)').run(args.ownership_id, args.kb_id, args.slug);
      return { ownership_id: args.ownership_id };
    }
    case 'release': {
      db.exec('BEGIN IMMEDIATE');
      try {
        const released = db.prepare('SELECT * FROM released_maintenance WHERE ownership_id=?').get(args.ownership_id);
        if (released) {
          if (released.kb_id !== args.kb_id || released.slug !== args.slug) throw new Error('Invalid maintenance ownership');
          db.exec('COMMIT');
          return null;
        }
        const lease = db.prepare('SELECT * FROM maintenance WHERE ownership_id=? OR kb_id=? OR slug=?')
          .get(args.ownership_id, args.kb_id, args.slug);
        if (lease && (lease.ownership_id !== args.ownership_id || lease.kb_id !== args.kb_id || lease.slug !== args.slug)) {
          throw new Error('Invalid maintenance ownership');
        }
        db.prepare('INSERT OR IGNORE INTO released_maintenance VALUES (?,?,?)').run(args.ownership_id, args.kb_id, args.slug);
        db.prepare('DELETE FROM maintenance WHERE ownership_id=?').run(args.ownership_id);
        db.exec('COMMIT');
        return null;
      } catch (error) { rollbackAndThrow(error); }
    }
    case 'backup-settle': {
      if (recoveryPins.size || db.prepare('SELECT 1 FROM maintenance LIMIT 1').get()
        || db.prepare('SELECT 1 FROM streams WHERE accepted_sequence>applied_sequence LIMIT 1').get()) {
        throw Object.assign(new Error('Backup maintenance is not drained'), { code: 'MAINTENANCE_NOT_DRAINED' });
      }
      const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      if (result.busy) throw Object.assign(new Error('Backup SQLite checkpoint is busy'), { code: 'MAINTENANCE_NOT_DRAINED' });
      return null;
    }
    case 'close': db.close(); return null;
    default: throw new Error(`Unknown journal operation: ${op}`);
  }
}
for (const stream of db.prepare('SELECT * FROM streams').all()) retirePayloads(stream);

parentPort.on('message', ({ id, op, args }) => {
  try {
    parentPort.postMessage({ id, value: execute(op, args) });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message, code: error.code });
  }
});
