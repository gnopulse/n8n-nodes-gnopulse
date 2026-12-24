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

// `read` is the resource and the operation, such as `block:getAll`.
export function readPath(read: string, getParameter: (name: string) => string): string {
  switch (read) {
    case 'block:getAll':
      return '/blocks';
    case 'pool:getAll':
      return '/pools';
    case 'transaction:getAll':
      return '/transactions';
    case 'transaction:get': {
      const hash = getParameter('transactionHash');
      if (!TX_HASH_PATTERN.test(hash)) {
        throw new Error('Enter a transaction hash');
      }
      return `/transactions/${encodeURIComponent(hash)}`;
    }
    case 'wallet:getTransfers': {
      const address = getParameter('address');
      if (!ADDRESS_PATTERN.test(address)) {
        throw new Error('Enter a gno address');
      }
      return `/wallets/${address}/transfers`;
    }
    case 'token:getHolders': {
      const path = getParameter('path');
      if (!TOKEN_PATH_PATTERN.test(path) || path.includes('..')) {
        throw new Error('Enter a token path');
      }
      return `/tokens/${encodeURIComponent(path)}/holders`;
    }
    default:
      throw new Error('Unknown read operation');
  }
}

const isIntegerBetween = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

export function readQuery(
  read: string,
  { limit, offset, cursor }: Page,
): Record<string, string | number> {
  if (
    !isIntegerBetween(limit, 1, MAX_LIMIT)
    || !isIntegerBetween(offset, 0, MAX_OFFSET)
    || cursor.length > MAX_CURSOR_LENGTH
  ) {
    throw new Error('Invalid pagination');
  }

  const usesOffset = read === 'pool:getAll' || read === 'token:getHolders';
  const usesCursor = !usesOffset && read !== 'transaction:get';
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
