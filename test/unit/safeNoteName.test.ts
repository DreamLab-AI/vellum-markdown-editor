// safeNoteName is the gate for the file a [[link]] creates when its target
// does not exist yet. These tests pin the names that must be refused.
// Pure module: no vscode import, no DOM.
import { test } from 'node:test';
import { equal } from 'node:assert/strict';

import { safeNoteName } from '../../src/links/resolver';

test('safeNoteName keeps ordinary names, folder paths and Com10', () => {
  equal(safeNoteName('Note'), 'Note.md');
  equal(safeNoteName('folder/Note'), 'folder/Note.md');
  equal(safeNoteName('Note.md'), 'Note.md');
  equal(safeNoteName('Com10'), 'Com10.md');
  equal(safeNoteName('Acme Inc.'), 'Acme Inc..md');
  equal(safeNoteName('people/Dr.'), 'people/Dr..md');
});

test('safeNoteName refuses reserved device names and folders ending in dot or space', () => {
  equal(safeNoteName('Nul'), null);
  equal(safeNoteName('aux'), null);
  equal(safeNoteName('COM1'), null);
  equal(safeNoteName('lpt9'), null);
  equal(safeNoteName('folder/Prn'), null);
  equal(safeNoteName('Draft./Note'), null);
  equal(safeNoteName('Draft /Note'), null);
});
