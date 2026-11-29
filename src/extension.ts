import * as vscode from 'vscode';
import { VellumEditorProvider } from './editorProvider';
import { insertTemplateCommand } from './template';
import { registerFileDeletionHandler } from './handlers/fileDeletionHandler';
import { SidebarProvider } from './sidebarProvider';
import { NoteManager } from './noteManager';
import { registerLinks } from './links/register';
import { copyLinkContext } from './ai/assistant';
import { GraphPanel } from './graph/graphPanel';

export function activate(context: vscode.ExtensionContext) {
  // Register the custom editor provider
  context.subscriptions.push(VellumEditorProvider.register(context));

  // Link index, Backlinks panel, link updates on rename, wikilinks in text
  const linkIndex = registerLinks(context);
  VellumEditorProvider.linkIndex = linkIndex;
  context.subscriptions.push(
    linkIndex.onDidChange(() => VellumEditorProvider.postLinkState()),
    vscode.commands.registerCommand('vellum.copyLinkContext', () =>
      copyLinkContext(linkIndex),
    ),
    // The note graph loads nothing until this command runs.
    vscode.commands.registerCommand('vellum.showGraph', () =>
      GraphPanel.show(context.extensionUri, linkIndex),
    ),
  );

  // Register file deletion handler for cleaning up attachments
  registerFileDeletionHandler(context);

  // Register Sidebar Webview Provider
  const sidebarProvider = new SidebarProvider(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebarProvider),
  );

  // File system watcher to refresh sidebar when markdown files are modified
  const mdWatcher = vscode.workspace.createFileSystemWatcher('**/*.md');
  context.subscriptions.push(mdWatcher);

  mdWatcher.onDidCreate(() => sidebarProvider.refresh());
  mdWatcher.onDidChange(() => sidebarProvider.refresh());
  mdWatcher.onDidDelete(() => sidebarProvider.refresh());

  context.subscriptions.push(
    vscode.commands.registerCommand('vellum.refreshSidebar', () => {
      sidebarProvider.refresh();
    }),
  );

  // Register the command to open a note in Vellum manually
  context.subscriptions.push(
    vscode.commands.registerCommand('vellum.openLiveEditor', (uri?: vscode.Uri) => {
      const targetUri = uri || vscode.window.activeTextEditor?.document.uri;
      if (targetUri) {
        vscode.commands.executeCommand('vscode.openWith', targetUri, 'vellum.editor');
      }
    }),
  );

  // Commands to forward to active webview
  const commands = [
    'sendToAI',
    'revealSelection',
    'copyReference',
    'insertLink',
    'save',
    'insertTable',
    'insertHeading1',
    'insertHeading2',
    'insertHeading3',
    'insertHeading4',
    'insertHeading5',
    'insertHeading6',
    'insertCodeBlock',
    'insertBlockquote',
    'insertImage',
    'toggleBold',
    'toggleItalic',
  ];

  commands.forEach((cmd) => {
    context.subscriptions.push(
      vscode.commands.registerCommand(`vellum.${cmd}`, () => {
        VellumEditorProvider.postCommandToActiveWebview(cmd);
      }),
    );
  });

  context.subscriptions.push(
    vscode.commands.registerCommand('vellum.insertTemplate', () => {
      insertTemplateCommand();
    }),
    vscode.commands.registerCommand('vellum.newNote', () => {
      NoteManager.createNewNote().then(() => sidebarProvider.refresh());
    }),
    vscode.commands.registerCommand('vellum.newNoteFromTemplate', () => {
      NoteManager.createNewNoteFromTemplate().then(() => sidebarProvider.refresh());
    }),
  );
}
