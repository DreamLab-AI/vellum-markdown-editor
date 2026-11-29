// The manifest is the extension's public surface: command, setting, editor and view IDs.
// These tests hold it to one namespace and check it against what the code registers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const contributes = manifest.contributes;
const commandIds: string[] = contributes.commands.map((c: { command: string }) => c.command);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.(ts|js|mjs)$/.test(name) ? [path] : [];
  });
}
const code = ['src', 'webview'].flatMap((d) => sources(join(root, d))).map((p) => [p, readFileSync(p, 'utf8')] as const);

test('manifest: every command is vellum.* with the category Vellum and no prefix in its title', () => {
  assert.ok(commandIds.length > 0);
  for (const c of contributes.commands) {
    assert.match(c.command, /^vellum\.[a-zA-Z0-9]+$/, c.command);
    assert.equal(c.category, 'Vellum', c.command);
    assert.doesNotMatch(c.title, /^(Vellum|Markdown Live)\s*:/, c.command);
  }
  assert.equal(new Set(commandIds).size, commandIds.length, 'no command is contributed twice');
});

test('manifest: settings, the editor, the views and the sidebar are vellum.*', () => {
  const groups = [].concat(contributes.configuration) as Array<{ title: string; properties: Record<string, unknown> }>;
  for (const group of groups) {
    assert.match(group.title, /^Vellum/);
    for (const key of Object.keys(group.properties)) assert.match(key, /^vellum\./, key);
  }
  assert.deepEqual(contributes.customEditors.map((e: { viewType: string }) => e.viewType), ['vellum.editor']);
  for (const [container, views] of Object.entries(contributes.views) as Array<[string, Array<{ id: string }>]>) {
    assert.match(container, /^vellum/);
    for (const view of views) assert.match(view.id, /^vellum\./, view.id);
  }
  for (const c of contributes.viewsContainers.activitybar) assert.equal(c.title, 'Vellum');
});

test('manifest: keybindings and menus name contributed commands, and every editor shortcut is scoped', () => {
  for (const k of contributes.keybindings) {
    assert.ok(commandIds.includes(k.command), `${k.key} runs ${k.command}`);
    assert.ok(k.when, `${k.key} has no when clause and would apply everywhere in VS Code`);
    // A custom editor stays "active" while focus is in a sidebar, the panel or a terminal.
    if (k.when.includes('activeCustomEditorId'))
      for (const elsewhere of ['!sideBarFocus', '!auxiliaryBarFocus', '!panelFocus', '!terminalFocus'])
        assert.ok(k.when.includes(elsewhere), `${k.key} lacks ${elsewhere}`);
  }
  for (const [menu, items] of Object.entries(contributes.menus) as Array<[string, Array<{ command?: string }>]>) {
    for (const item of items) if (item.command) assert.ok(commandIds.includes(item.command), `${menu}: ${item.command}`);
  }
});

test('manifest: the code registers every contributed command', () => {
  const text = code.map(([, t]) => t).join('\n');
  const extension = code.find(([p]) => p.endsWith(join('src', 'extension.ts')))![1];
  // Commands forwarded to the editor are registered in a loop from a list of names.
  const list = /const commands = \[([^\]]+)\]/.exec(extension);
  assert.ok(list, 'the forwarded-command list is in src/extension.ts');
  const forwarded = [...list[1].matchAll(/'([a-zA-Z0-9]+)'/g)].map((m) => `vellum.${m[1]}`);
  const direct = [...text.matchAll(/registerCommand\(\s*['`](vellum\.[a-zA-Z0-9]+)['`]/g)].map((m) => m[1]);
  const registered = new Set([...forwarded, ...direct]);
  assert.deepEqual(commandIds.filter((id) => !registered.has(id)), [], 'contributed but never registered');
  assert.deepEqual([...registered].filter((id) => !commandIds.includes(id)).sort(), [], 'registered but not contributed');
});

test('manifest: when clauses and the code name the contributed editor and views', () => {
  const editor: string = contributes.customEditors[0].viewType;
  const views: string[] = Object.values(contributes.views as Record<string, Array<{ id: string }>>).flat().map((v) => v.id);
  const whens: string[] = [
    ...contributes.keybindings.map((k: { when?: string }) => k.when ?? ''),
    ...Object.values(contributes.menus as Record<string, Array<{ when?: string }>>).flat().map((m) => m.when ?? ''),
  ];
  for (const when of whens) {
    for (const m of when.matchAll(/activeCustomEditorId == '?([\w.]+)'?/g)) assert.equal(m[1], editor, when);
    for (const m of when.matchAll(/\bview == ([\w.]+)/g)) assert.ok(views.includes(m[1]), when);
  }
  for (const w of contributes.viewsWelcome ?? []) assert.ok(views.includes(w.view), w.view);
  const text = code.map(([, t]) => t).join('\n');
  // Every editor or view ID the code declares or opens is one the manifest contributes.
  const declared = [...text.matchAll(/(?:viewType|viewId) = '(vellum\.[\w.]+)'/g)].map((m) => m[1]);
  assert.ok(declared.includes(editor), 'the editor provider declares the contributed viewType');
  for (const view of views) assert.ok(declared.includes(view), `${view} is declared in code`);
  for (const id of declared) assert.ok([editor, ...views, 'vellum.graph'].includes(id), `${id} is not contributed`);
  const opened = [...text.matchAll(/'vscode\.openWith',[^,]+,\s*'([\w.]+)'/g)].map((m) => m[1]);
  assert.ok(opened.length > 0);
  // 'default' is VS Code's own text editor.
  for (const id of opened) assert.ok(id === editor || id === 'default', id);
  assert.ok(opened.includes(editor));
});

test('manifest: upstream names are gone from the manifest and the code', () => {
  const old = /markdown-live|markdownLive|Markdown Live(?! Editor by Thinh Vu)/;
  // The description credits the upstream project by its name, which is not an identifier.
  const { description: _credit, ...rest } = manifest;
  assert.doesNotMatch(JSON.stringify(rest), old, 'package.json');
  for (const [path, text] of code) assert.doesNotMatch(text, old, path);
});

test('manifest: icon files exist', () => {
  const icons = [manifest.icon, ...contributes.viewsContainers.activitybar.map((c: { icon: string }) => c.icon)];
  for (const c of contributes.commands) if (c.icon && typeof c.icon === 'object') icons.push(c.icon.light, c.icon.dark);
  for (const icon of icons) assert.ok(existsSync(join(root, icon)), icon);
});
