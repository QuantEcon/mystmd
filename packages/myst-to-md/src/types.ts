import type { Handle, State } from 'mdast-util-to-markdown';
import type { VFile } from 'vfile';

export type NestedKinds = {
  role: number;
  directive: number;
};

export type NestedLevels = {
  nestedLevels: NestedKinds;
  nestedMaxLevels: NestedKinds;
};

export type NestedState = State & Partial<NestedLevels>;

export type Parent = Parameters<Handle>[1];

export type ImageUrlOptions = {
  /**
   * Called with each image url as it is written, before any escaping, and possibly more
   * than once for an image
   */
  onImageUrl?: (url: string) => void;
};

export type Validator = (node: any, file: VFile) => void;
