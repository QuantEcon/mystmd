import type { ValidationOptions } from 'simple-validators';
import {
  defined,
  incrementOptions,
  validateObjectKeys,
  validateString,
  validateUrl,
  validationError,
} from 'simple-validators';
import type { MystToIpynbSettings } from './types.js';

export const MYST_TO_IPYNB_SETTINGS = ['header', 'images_url'];

/**
 * The address a website serves its images from: an absolute http or https URL with no
 * query or fragment. It is returned ending in `/`, which is added if missing, so that an
 * image's name can be appended to it.
 */
export function validateImagesUrl(input: any, opts: ValidationOptions): string | undefined {
  const value = validateUrl(input, opts)?.trim();
  if (value === undefined) return undefined;
  const { protocol, host } = new URL(value);
  // `new URL` also takes `http:example.org` and `https:/example.org`, so the `//` is checked too
  if (
    (protocol !== 'http:' && protocol !== 'https:') ||
    !/^https?:\/\/[^/]/i.test(value) ||
    !host
  ) {
    return validationError(`must be an http or https URL: ${value}`, opts);
  }
  if (value.includes('?') || value.includes('#')) {
    return validationError(`must not have a query or fragment: ${value}`, opts);
  }
  return value.endsWith('/') ? value : `${value}/`;
}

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
  if (defined(settings.images_url)) {
    const images_url = validateImagesUrl(settings.images_url, incrementOptions('images_url', opts));
    if (images_url) output.images_url = images_url;
  }
  if (Object.keys(output).length === 0) return undefined;
  return output;
}

/**
 * Combine `myst_to_ipynb` settings with those they are filled from, key by key: each key
 * set on `base` (a page, or a `myst.yml` over a file it `extends:`) is kept, and the others
 * come from `filler`. So a page that switches the project's header off with `header: ''`
 * keeps the project's `images_url`.
 */
export function fillMystToIpynbSettings(
  base?: MystToIpynbSettings,
  filler?: MystToIpynbSettings,
): MystToIpynbSettings | undefined {
  if (!base && !filler) return undefined;
  return { ...filler, ...base };
}
