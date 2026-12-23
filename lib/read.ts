const TX_HASH_PATTERN = /^(?:[A-Fa-f0-9]{64}|[A-Za-z0-9+/]{43}=)$/;
const ADDRESS_PATTERN = /^g1[a-z0-9]{38}$/;
const TOKEN_PATH_PATTERN = /^gno\.land\/[rp]\/[A-Za-z0-9_./-]+$/;

const MAX_LIMIT = 100;
const MAX_OFFSET = 100_000;
const MAX_CURSOR_LENGTH = 4096;

export interface Page {
  limit: number;
  offset: number;
  cursor: string;
}

export function readPath(operation: string, resource: string): string {
  switch (operation) {
    case 'blocks':
    case 'transactions':
    case 'pools':
      return `/${operation}`;
    case 'transaction':
      if (!TX_HASH_PATTERN.test(resource)) {
        throw new Error('Enter a transaction hash');
      }
      return `/transactions/${encodeURIComponent(resource)}`;
    case 'walletTransfers':
      if (!ADDRESS_PATTERN.test(resource)) {
        throw new Error('Enter a gno address');
      }
      return `/wallets/${resource}/transfers`;
    case 'tokenHolders':
      if (!TOKEN_PATH_PATTERN.test(resource) || resource.includes('..')) {
        throw new Error('Enter a token path');
      }
      return `/tokens/${encodeURIComponent(resource)}/holders`;
    default:
      throw new Error('Unknown read operation');
  }
}

const isIntegerBetween = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

export function readQuery(
  operation: string,
  { limit, offset, cursor }: Page,
): Record<string, string | number> {
  if (
    !isIntegerBetween(limit, 1, MAX_LIMIT)
    || !isIntegerBetween(offset, 0, MAX_OFFSET)
    || cursor.length > MAX_CURSOR_LENGTH
  ) {
    throw new Error('Invalid pagination');
  }

  const usesOffset = operation === 'pools' || operation === 'tokenHolders';
  const usesCursor = !usesOffset && operation !== 'transaction';
  if ((cursor && !usesCursor) || (offset && !usesOffset)) {
    throw new Error('This operation does not use that pagination parameter');
  }
  if (usesOffset) {
    return { limit, offset };
  }
  if (usesCursor) {
    return cursor ? { limit, before: cursor } : { limit };
  }
  return {};
}
