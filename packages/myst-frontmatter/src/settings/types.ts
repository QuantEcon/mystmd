type OutputRemovalOptions = 'show' | 'remove' | 'remove-warn' | 'remove-error' | 'warn' | 'error';

export type MystToTexSettings = {
  codeStyle?: 'verbatim' | 'minted' | 'listings';
  beamer?: boolean;
};

export type MystToIpynbSettings = {
  /**
   * Markdown written verbatim as the first cell of every exported notebook,
   * such as a logo header. An empty string (on a page) means no header cell.
   */
  header?: string;
  /**
   * The address a website serves its images from, ending in `/`, which the export's
   * `images: site` writes each image's name after.
   */
  images_url?: string;
  /**
   * The address of the website, ending in `/`, which the export writes before a page's
   * path in a link to another page. Without it, such a link is written as its text.
   */
  site_url?: string;
};

export type ParserSettings = {
  dollarmath?: boolean;
  strikethrough?: boolean;
};

export type ProjectSettings = {
  output_stderr?: OutputRemovalOptions;
  output_stdout?: OutputRemovalOptions;
  output_matplotlib_strings?: OutputRemovalOptions;
  myst_to_tex?: MystToTexSettings;
  myst_to_ipynb?: MystToIpynbSettings;
  parser?: ParserSettings;
  infer_dois_from_urls?: boolean;
};
