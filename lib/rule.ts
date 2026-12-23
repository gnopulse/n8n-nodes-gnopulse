import type { IDataObject } from 'n8n-workflow';

const MAX_COUNT = 1_000_000;
const MAX_WINDOW_MINUTES = 1440;
const MAX_PARAMS_LENGTH = 16_000;

// Templates that define their own window.
export const WINDOWED_TEMPLATES = ['realm_failure_spike', 'realm_event_stops'];

const INTEGER_PARAMS: Record<string, number> = {
  count: MAX_COUNT,
  within_secs: MAX_WINDOW_MINUTES * 60,
  absent_for_secs: MAX_WINDOW_MINUTES * 60,
};

export interface RollingWindow extends IDataObject {
  count_gte: number;
  within_secs: number;
}

function parseInteger(value: unknown, label: string, max: number): number {
  const parsed = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`${label} must be a whole number from 1 to ${max.toLocaleString('en-US')}`);
  }
  return parsed;
}

function parseFunctions(value: unknown): string[] {
  const names = typeof value === 'string'
    ? value.split(',').map(name => name.trim()).filter(Boolean)
    : value;
  if (
    !Array.isArray(names)
    || names.length === 0
    || !names.every(name => typeof name === 'string' && name.length > 0)
  ) {
    throw new Error('functions must be a list of function names');
  }
  return names;
}

export function parseTemplateName(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,99}$/.test(value)) {
    throw new Error('Invalid template name');
  }
  return value;
}

export function parseTemplateParams(value: unknown): IDataObject {
  let params: unknown = value;
  if (typeof value === 'string') {
    try {
      params = JSON.parse(value);
    }
    catch {
      throw new Error('Template parameters must be a JSON object');
    }
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('Template parameters must be a JSON object');
  }
  if (JSON.stringify(params).length > MAX_PARAMS_LENGTH) {
    throw new Error('Template parameters are too long');
  }

  const parsed: IDataObject = { ...params };
  for (const [name, max] of Object.entries(INTEGER_PARAMS)) {
    if (name in parsed) {
      parsed[name] = parseInteger(parsed[name], name, max);
    }
  }
  if ('functions' in parsed) {
    parsed.functions = parseFunctions(parsed.functions);
  }
  return parsed;
}

const isUnset = (value: unknown): boolean =>
  value === undefined || value === null || ['', '0'].includes(String(value).trim());

export function parseRollingWindow(
  template: string,
  count: unknown,
  minutes: unknown,
): RollingWindow | undefined {
  if (WINDOWED_TEMPLATES.includes(template) || (isUnset(count) && isUnset(minutes))) {
    return undefined;
  }
  if (isUnset(count) || isUnset(minutes)) {
    throw new Error('Set both Number of Matches and Within Minutes, or neither');
  }
  return {
    count_gte: parseInteger(count, 'Number of Matches', MAX_COUNT),
    within_secs: parseInteger(minutes, 'Within Minutes', MAX_WINDOW_MINUTES) * 60,
  };
}
