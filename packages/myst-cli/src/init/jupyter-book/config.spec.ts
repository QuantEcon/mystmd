import { describe, expect, test } from 'vitest';
import { intersphinxReferences, upgradeConfig, validateJupyterBookConfig } from './config.js';

describe('upgradeConfig', () => {
  test('bibtex_bibfiles becomes the project bibliography', () => {
    const data = validateJupyterBookConfig({
      title: 'A book',
      bibtex_bibfiles: ['_static/quant-econ.bib', 'references.bib'],
    });
    expect(data).toBeDefined();
    const { project } = upgradeConfig(data!);
    expect(project.bibliography).toEqual(['_static/quant-econ.bib', 'references.bib']);
  });
  test('no bibtex_bibfiles leaves the bibliography unset', () => {
    const data = validateJupyterBookConfig({ title: 'A book' });
    const { project } = upgradeConfig(data!);
    expect(project.bibliography).toBeUndefined();
  });
  test('the intersphinx mapping becomes the project references', () => {
    const data = validateJupyterBookConfig({
      title: 'A book',
      sphinx: {
        config: {
          intersphinx_mapping: {
            python: ['https://docs.python.org/3', null],
            intro: ['https://intro.quantecon.org/', null],
          },
        },
      },
    });
    const { project } = upgradeConfig(data!);
    expect(project.references).toEqual({
      python: { url: 'https://docs.python.org/3' },
      intro: { url: 'https://intro.quantecon.org/' },
    });
  });
  test('no intersphinx mapping leaves the references unset', () => {
    const data = validateJupyterBookConfig({ title: 'A book', sphinx: { config: {} } });
    expect(upgradeConfig(data!).project.references).toBeUndefined();
  });
  test('an intersphinx mapping mystmd cannot take is left out, with a warning', () => {
    const { references, warnings } = intersphinxReferences({
      numpy: ['https://numpy.org/doc/stable', 'numpy.inv'],
      'py3.12': ['https://docs.python.org/3.12', null],
      local: ['_build/other', null],
    });
    expect(references).toEqual({ numpy: { url: 'https://numpy.org/doc/stable' } });
    expect(warnings).toEqual([
      'intersphinx mapping "numpy": its inventory location is dropped; mystmd reads https://numpy.org/doc/stable/objects.inv',
      'intersphinx mapping "py3.12" is not carried into myst.yml',
      'intersphinx mapping "local" is not carried into myst.yml',
    ]);
  });
});
