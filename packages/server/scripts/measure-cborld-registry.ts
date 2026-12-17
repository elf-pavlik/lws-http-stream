import { isDeepStrictEqual } from 'node:util';
import {
  decode as cborldDecode,
  encode as cborldEncode,
} from '@digitalbazaar/cborld';
import {
  ACTIVITYSTREAMS_CONTEXT_URL,
  LWS_CONTEXT_URL,
  LWS_CONTEXT_VALUE,
  createContextDocumentLoader,
  withInlineContext,
} from '../src/context.ts';
import { stripContext } from '../src/cborld.ts';
import { notificationFixtures } from '../src/notifications.ts';
import type { LwsNotification } from '../src/notifications.ts';

/**
 * Local placeholder for a prospective registry entry. Entry IDs 0-255 are
 * reserved by the CBOR-LD registry, and an ID >= 24 adds one or more bytes to
 * every CBOR-LD envelope. 1000 is used here only as a realistic example.
 */
const EXPERIMENTAL_REGISTRY_ENTRY_ID = 1000;
const DEFAULT_REGISTRY_ENTRY_ID = 1;

interface CompressionTable {
  type: string;
  /** Registry YAML/JSON tables map numeric IDs to values. */
  table: Record<string, string>;
}

interface RegistryEntry {
  id: number;
  domain: string;
  provisional: boolean;
  compressionTable: CompressionTable[];
}

const notificationTypeTable: CompressionTable = {
  type: 'url',
  table: {
    '5': 'Notification',
    '6': 'DataResource',
    '7': 'Create',
    '8': 'Update',
    '9': 'Delete',
    '10': 'Move',
  },
};

function createRegistryEntry({
  contexts = false,
  typeTerms = false,
}: {
  contexts?: boolean;
  typeTerms?: boolean;
}): RegistryEntry {
  const compressionTable: CompressionTable[] = [];
  if (contexts) {
    compressionTable.push({
      type: 'context',
      table: {
        '1': LWS_CONTEXT_URL,
        '2': ACTIVITYSTREAMS_CONTEXT_URL,
      },
    });
  }
  if (typeTerms) {
    compressionTable.push(notificationTypeTable);
  }
  return {
    id: EXPERIMENTAL_REGISTRY_ENTRY_ID,
    domain: 'LWS notifications compression experiment',
    provisional: true,
    compressionTable,
  };
}

/**
 * Convert the registry's `typeTables` representation into the Map-of-Maps
 * shape expected by @digitalbazaar/cborld's `typeTableLoader`.
 */
function typeTableFromRegistryEntry(
  entry: RegistryEntry,
): Map<string, Map<string, number>> {
  const typeTable = new Map<string, Map<string, number>>();
  for (const { type, table } of entry.compressionTable) {
    const valuesToIds = new Map<string, number>();
    for (const [id, value] of Object.entries(table)) {
      valuesToIds.set(value, Number(id));
    }
    typeTable.set(type, valuesToIds);
  }
  return typeTable;
}

function createTypeTableLoader(entry: RegistryEntry) {
  const typeTable = typeTableFromRegistryEntry(entry);
  return async ({ registryEntryId }: { registryEntryId: number }) => {
    if (registryEntryId !== entry.id) {
      throw new Error(`No experimental type table for registry entry ${registryEntryId}.`);
    }
    return typeTable;
  };
}

interface Variant {
  name: string;
  registryEntryId: number;
  entry?: RegistryEntry;
}

const variants: Variant[] = [
  {
    name: 'entry 1 (current default)',
    registryEntryId: DEFAULT_REGISTRY_ENTRY_ID,
  },
  {
    name: 'entry 1000 (empty table)',
    registryEntryId: EXPERIMENTAL_REGISTRY_ENTRY_ID,
    entry: createRegistryEntry({}),
  },
  {
    name: 'entry 1000 + context URLs',
    registryEntryId: EXPERIMENTAL_REGISTRY_ENTRY_ID,
    entry: createRegistryEntry({ contexts: true }),
  },
  {
    name: 'entry 1000 + notification type terms only',
    registryEntryId: EXPERIMENTAL_REGISTRY_ENTRY_ID,
    entry: createRegistryEntry({ typeTerms: true }),
  },
  {
    name: 'entry 1000 + context URLs + notification type terms',
    registryEntryId: EXPERIMENTAL_REGISTRY_ENTRY_ID,
    entry: createRegistryEntry({ contexts: true, typeTerms: true }),
  },
];

const documentLoader = createContextDocumentLoader();
const notifications: readonly LwsNotification[] = notificationFixtures;

async function measureVariant(variant: Variant): Promise<{
  sizes: number[];
  total: number;
}> {
  const typeTableLoader = variant.entry
    ? createTypeTableLoader(variant.entry)
    : undefined;
  const sizes: number[] = [];

  for (const notification of notifications) {
    const jsonldDocument = withInlineContext(notification);
    const bytes = await cborldEncode({
      jsonldDocument,
      documentLoader,
      format: 'cbor-ld-1.0',
      registryEntryId: variant.registryEntryId,
      typeTableLoader,
    });
    sizes.push(bytes.length);

    const decoded = await cborldDecode({
      cborldBytes: bytes,
      documentLoader,
      typeTableLoader,
    });
    if (!isDeepStrictEqual(decoded['@context'], LWS_CONTEXT_VALUE)) {
      throw new Error(`Context round-trip failed for ${variant.name}.`);
    }
    if (!isDeepStrictEqual(stripContext(decoded), notification)) {
      throw new Error(`Notification round-trip failed for ${variant.name}.`);
    }
  }

  return {
    sizes,
    total: sizes.reduce((sum, size) => sum + size, 0),
  };
}

const results = [];
for (const variant of variants) {
  results.push({ variant, ...(await measureVariant(variant)) });
}

const baseline = results[0]!;
const sameIdEmpty = results[1]!;
const candidate = results[results.length - 1]!;

console.log(
  `CBOR-LD notification fixtures: ${notifications.length} items, inline context, format cbor-ld-1.0`,
);
console.log('');
console.log(
  'Variant'.padEnd(62),
  'Total'.padStart(6),
  'Avg'.padStart(7),
  'vs entry 1'.padStart(20),
);
for (const result of results) {
  const diff = result.total - baseline.total;
  const percent = (diff / baseline.total) * 100;
  const sign = diff > 0 ? '+' : '';
  console.log(
    result.variant.name.padEnd(62),
    String(result.total).padStart(6),
    (result.total / notifications.length).toFixed(1).padStart(7),
    `${sign}${diff} (${sign}${percent.toFixed(1)}%)`.padStart(20),
  );
}

console.log('');
console.log(
  `Payload-only change vs same entry ID (entry 1000 empty table): ` +
    `${sameIdEmpty.total} -> ${candidate.total} bytes ` +
    `(${(((candidate.total - sameIdEmpty.total) / sameIdEmpty.total) * 100).toFixed(1)}%)`,
);
console.log(
  'Per-item sizes for entry 1:',
  baseline.sizes.join(', '),
);
console.log(
  'Per-item sizes for entry 1000 + context URLs + notification type terms:',
  candidate.sizes.join(', '),
);
