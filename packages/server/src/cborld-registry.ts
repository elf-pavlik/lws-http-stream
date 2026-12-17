import { ACTIVITYSTREAMS_CONTEXT_URL, LWS_CONTEXT_URL } from './context.ts';

/** Registry entry 1 is the CBOR-LD 1.0 default registry (no custom codes). */
export const CBORLD_DEFAULT_REGISTRY_ENTRY_ID = 1;

/**
 * Local placeholder for the prospective LWS notifications registry entry.
 * The real registry entry ID can be substituted when it is allocated.
 */
export const CBORLD_CUSTOM_REGISTRY_ENTRY_ID = 1000;

export const CBORLD_MODES = ['default', 'custom'] as const;
export type CborLdMode = (typeof CBORLD_MODES)[number];
export const DEFAULT_CBORLD_MODE: CborLdMode = 'default';

export const LWS_NOTIFICATION_TYPE_TERMS = [
  'Notification',
  'DataResource',
  'Create',
  'Update',
  'Delete',
  'Move',
] as const;

export function registryEntryIdForCborLdMode(mode: CborLdMode): number {
  return mode === 'custom'
    ? CBORLD_CUSTOM_REGISTRY_ENTRY_ID
    : CBORLD_DEFAULT_REGISTRY_ENTRY_ID;
}

/**
 * Build the experimental compression table registered for LWS notifications:
 * codes for the two public context URLs and for the notification/activity
 * type terms used in the fixtures.
 */
export function createCustomCborLdTypeTable(): Map<string, Map<string, number>> {
  const contextTable = new Map<string, number>([
    [LWS_CONTEXT_URL, 1],
    [ACTIVITYSTREAMS_CONTEXT_URL, 2],
  ]);
  const urlTable = new Map<string, number>(
    LWS_NOTIFICATION_TYPE_TERMS.map((term, index) => [term, index + 1]),
  );
  return new Map<string, Map<string, number>>([
    ['context', contextTable],
    ['url', urlTable],
  ]);
}

export async function customCborLdTypeTableLoader({
  registryEntryId,
}: {
  registryEntryId: number;
}): Promise<Map<string, Map<string, number>> | undefined> {
  if (registryEntryId !== CBORLD_CUSTOM_REGISTRY_ENTRY_ID) {
    return undefined;
  }
  return createCustomCborLdTypeTable();
}
