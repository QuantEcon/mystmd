import type { ValidationOptions } from 'simple-validators';
import { defined, incrementOptions, validateObjectKeys, validateString } from 'simple-validators';
import type { MystToIpynbSettings } from './types.js';

export const MYST_TO_IPYNB_SETTINGS = ['header'];

export function validateMystToIpynbSettings(
  value: Record<string, any>,
  opts: ValidationOptions,
): MystToIpynbSettings | undefined {
  const output: MystToIpynbSettings = {};
  const settings = validateObjectKeys(value, { optional: MYST_TO_IPYNB_SETTINGS }, opts);
  if (!settings) return undefined;
  if (defined(settings.header)) {
    // An empty string is kept: on a page it switches off the project's header.
    const header = validateString(settings.header, incrementOptions('header', opts));
    if (header !== undefined) output.header = header;
  }
  if (Object.keys(output).length === 0) return undefined;
  return output;
}
