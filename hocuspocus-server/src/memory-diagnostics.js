import { getHeapStatistics } from 'node:v8';

const DEFAULT_INTERVAL_MS = 30_000;
const MAX_LARGEST_DOCUMENTS = 5;
const MEBIBYTE = 1024 * 1024;

function toMegabytes(bytes) {
  return Math.round((Number(bytes) / MEBIBYTE) * 10) / 10;
}

function collectionSize(value) {
  return Number.isFinite(value?.size) ? value.size : 0;
}

function documentMetrics(name, document) {
  const sharedTypes = document?.share;
  let wikiRoots = 0;
  if (sharedTypes?.keys) {
    for (const key of sharedTypes.keys()) {
      if (String(key).startsWith('wiki-root-')) wikiRoots += 1;
    }
  }

  return {
    name,
    clients: typeof document?.getConnectionsCount === 'function'
      ? document.getConnectionsCount()
      : 0,
    entities: collectionSize(sharedTypes?.get('entities')),
    edges: collectionSize(sharedTypes?.get('edges')),
    wiki_registrations: collectionSize(sharedTypes?.get('wikis')),
    wiki_roots: wikiRoots,
    dirty_wiki_roots: collectionSize(document?.__dirtyWikiRootVersions),
    shared_types: collectionSize(sharedTypes),
  };
}

function documentWeight(metrics) {
  return metrics.entities + metrics.edges + metrics.wiki_roots + metrics.shared_types;
}

function addLargestDocument(largest, metrics) {
  const weight = documentWeight(metrics);
  const index = largest.findIndex((candidate) => weight > documentWeight(candidate));
  if (index === -1) {
    if (largest.length < MAX_LARGEST_DOCUMENTS) largest.push(metrics);
  } else {
    largest.splice(index, 0, metrics);
    if (largest.length > MAX_LARGEST_DOCUMENTS) largest.pop();
  }
}

function summarizeDocuments(documents) {
  const totals = {
    clients: 0,
    entities: 0,
    edges: 0,
    wiki_registrations: 0,
    wiki_roots: 0,
    dirty_wiki_roots: 0,
    shared_types: 0,
  };
  const largest = [];

  for (const [name, document] of documents?.entries?.() ?? []) {
    const metrics = documentMetrics(name, document);
    for (const key of Object.keys(totals)) totals[key] += metrics[key];
    addLargestDocument(largest, metrics);
  }

  return { totals, largest };
}

export function createMemoryDiagnostics({
  documents = new Map(),
  getConnectionsCount = () => 0,
  log = console.log,
  memoryUsage = process.memoryUsage,
  heapStatistics = getHeapStatistics,
  intervalMs = DEFAULT_INTERVAL_MS,
} = {}) {
  let timer = null;

  function snapshot(event, details = {}) {
    const {
      documentName,
      document,
      clientsCount,
      ...safeDetails
    } = details;
    const usage = memoryUsage();
    const heap = heapStatistics();
    const memoryMb = {
      rss: toMegabytes(usage.rss),
      heap_total: toMegabytes(usage.heapTotal),
      heap_used: toMegabytes(usage.heapUsed),
      external: toMegabytes(usage.external),
      array_buffers: toMegabytes(usage.arrayBuffers),
      heap_limit: toMegabytes(heap.heap_size_limit),
    };
    const { totals, largest } = summarizeDocuments(documents);
    const resolvedDocument = document ?? documents?.get?.(documentName);
    const payload = {
      event,
      memory_mb: memoryMb,
      heap_used_pct: memoryMb.heap_limit > 0
        ? Math.round((memoryMb.heap_used / memoryMb.heap_limit) * 1000) / 10
        : null,
      loaded_documents: collectionSize(documents),
      connections: getConnectionsCount(),
      document: resolvedDocument
        ? {
            ...documentMetrics(documentName ?? resolvedDocument.name ?? 'unknown', resolvedDocument),
            ...(Number.isFinite(clientsCount) ? { clients: clientsCount } : {}),
          }
        : undefined,
      document_totals: totals,
      largest_documents: largest,
      ...safeDetails,
    };

    log(`[MEMORY] ${JSON.stringify(payload)}`);
    return payload;
  }

  return {
    snapshot,
    start() {
      if (timer || !Number.isFinite(intervalMs) || intervalMs <= 0) return;
      timer = setInterval(() => snapshot('periodic'), intervalMs);
      timer.unref?.();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
  };
}
