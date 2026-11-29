import { getHtmlForWebview } from './webview/template';
import { handleWebviewMessage } from './handlers/messageHandler';
import * as vscode from 'vscode';
import { escapeHtml, newNonce } from './security';
import type { LinkIndex } from './links/linkIndex';

export class VellumEditorProvider implements vscode.CustomTextEditorProvider {
  public static currentPanel: vscode.WebviewPanel | undefined;
  public static currentDocument: vscode.TextDocument | undefined;
  public static openPanels: { panel: vscode.WebviewPanel; document: vscode.TextDocument }[] = [];
  public static linkIndex: LinkIndex | undefined;

  /** Tell each open editor which of its wikilinks point at no note. */
  public static postLinkState(only?: vscode.WebviewPanel) {
    const index = VellumEditorProvider.linkIndex;
    if (!index) return;
    for (const { panel, document } of VellumEditorProvider.openPanels) {
      if (only && panel !== only) continue;
      void panel.webview.postMessage({
        type: 'linkState',
        unresolved: index.unresolvedTargets(document.uri),
      });
    }
  }

  /** The extension's install location (bundled assets live under dist/). */
  public get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  public static postCommandToActiveWebview(command: string) {
    if (VellumEditorProvider.currentPanel) {
      VellumEditorProvider.currentPanel.webview.postMessage({ type: 'command', command });
    }
  }

  public static insertTextToActiveWebview(text: string) {
    if (VellumEditorProvider.currentPanel) {
      VellumEditorProvider.currentPanel.webview.postMessage({ type: 'insertText', text });
    } else if (vscode.window.activeTextEditor) {
      const editor = vscode.window.activeTextEditor;
      editor.edit((editBuilder) => {
        editBuilder.insert(editor.selection.active, text);
      });
    } else {
      vscode.window.showWarningMessage('No active Vellum editor found to insert template.');
    }
  }

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new VellumEditorProvider(context);
    const providerRegistration = vscode.window.registerCustomEditorProvider(
      VellumEditorProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
      },
    );

    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('vellum')) {
          for (const { panel, document } of VellumEditorProvider.openPanels) {
            panel.webview.html = getHtmlForWebview(panel.webview, document, context);
          }
        }
      }),
    );

    return providerRegistration;
  }

  private static readonly viewType = 'vellum.editor';

  constructor(private readonly context: vscode.ExtensionContext) {}

  public isUpdatingFromWebview = false;
  public lastReceivedText: string | undefined = undefined;

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    // Hack: VS Code Custom Editors do not support split diff views natively.
    // If we detect this document is opened inside a Diff Editor, we render a fallback UI.
    let isDiffEditor = document.uri.scheme === 'git';
    let diffTab: vscode.Tab | undefined;
    if (!isDiffEditor) {
      for (const group of vscode.window.tabGroups.all) {
        for (const tab of group.tabs) {
          if (tab.input instanceof vscode.TabInputTextDiff) {
            if (
              tab.input.original.toString() === document.uri.toString() ||
              tab.input.modified.toString() === document.uri.toString()
            ) {
              isDiffEditor = true;
              diffTab = tab;
              break;
            }
          }
        }
        if (isDiffEditor) break;
      }
    }

    const config = vscode.workspace.getConfiguration('vellum');
    const lang = config.get<string>('language', 'en');

    if (isDiffEditor) {
      const title =
        lang === 'vi'
          ? 'Vellum không hỗ trợ xem Git Diff'
          : 'Vellum does not support Git Diff view';
      const desc =
        lang === 'vi'
          ? 'Giao diện xem Diff chia đôi màn hình hiện chỉ khả dụng ở trình soạn thảo mặc định của VS Code.'
          : 'The split-screen Diff view is currently only available in the default VS Code text editor.';
      const btn =
        lang === 'vi' ? 'Chuyển sang Standard Text Editor' : 'Switch to Standard Text Editor';

      const nonce = newNonce();
      webviewPanel.webview.options = { enableScripts: true };
      webviewPanel.webview.html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
          <style>
            body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 20px; text-align: center; margin-top: 50px; }
            button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 10px 20px; border-radius: 4px; cursor: pointer; font-size: 14px; }
            button:hover { background: var(--vscode-button-hoverBackground); }
            .icon { font-size: 48px; margin-bottom: 20px; opacity: 0.8; }
          </style>
        </head>
        <body>
          <div class="icon">🔍</div>
          <h2>${escapeHtml(title)}</h2>
          <p>${escapeHtml(desc)}</p>
          <br/>
          <button id="reopen">${escapeHtml(btn)}</button>
          <script nonce="${nonce}">
            const api = acquireVsCodeApi();
            document.getElementById('reopen').addEventListener('click', () => api.postMessage({ command: 'reopen' }));
          </script>
        </body>
        </html>
      `;
      webviewPanel.webview.onDidReceiveMessage(async (e) => {
        if (e && typeof e === 'object' && e.command === 'reopen') {
          if (diffTab && diffTab.input instanceof vscode.TabInputTextDiff) {
            const original = diffTab.input.original;
            const modified = diffTab.input.modified;
            const label = diffTab.label;

            await vscode.window.tabGroups.close(diffTab);
            setTimeout(() => {
              vscode.commands.executeCommand('vscode.diff', original, modified, label, {
                override: 'default',
              });
            }, 100);
          } else {
            vscode.commands.executeCommand('vscode.openWith', document.uri, 'default');
          }
        }
      });
      return;
    }

    const docDir = vscode.Uri.joinPath(document.uri, '..');
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);

    const localResourceRoots = [vscode.Uri.joinPath(this.context.extensionUri, 'dist'), docDir];
    if (workspaceFolder) {
      localResourceRoots.push(workspaceFolder.uri);
    }

    // Setup webview
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: localResourceRoots,
    };
    webviewPanel.webview.html = getHtmlForWebview(webviewPanel.webview, document, this.context);

    VellumEditorProvider.openPanels.push({ panel: webviewPanel, document });

    webviewPanel.onDidChangeViewState((e) => {
      if (e.webviewPanel.active) {
        VellumEditorProvider.currentPanel = e.webviewPanel;
        VellumEditorProvider.currentDocument = document;
      }
    });
    if (webviewPanel.active) {
      VellumEditorProvider.currentPanel = webviewPanel;
      VellumEditorProvider.currentDocument = document;
    }

    // Send initial content
    const updateWebview = () => {
      if (this.isUpdatingFromWebview) return;
      webviewPanel.webview.postMessage({
        type: 'update',
        text: document.getText(),
      });
    };

    // Listen for document changes (e.g. from git pull or external editor)
    const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() === document.uri.toString()) {
        const currentText = document.getText().replace(/\r\n/g, '\n');
        if (this.lastReceivedText !== undefined && this.lastReceivedText === currentText) {
          // This change was triggered by our own updateTextDocument, so don't echo it back
          return;
        }
        updateWebview();
      }
    });

    webviewPanel.onDidDispose(() => {
      changeDocumentSubscription.dispose();
      VellumEditorProvider.openPanels = VellumEditorProvider.openPanels.filter(
        (p) => p.panel !== webviewPanel,
      );
      if (VellumEditorProvider.currentPanel === webviewPanel) {
        VellumEditorProvider.currentPanel = undefined;
        VellumEditorProvider.currentDocument = undefined;
      }
    });

    // Receive messages from webview
    // Receive messages from webview
    webviewPanel.webview.onDidReceiveMessage(async (e) => {
      await handleWebviewMessage(e, document, webviewPanel, this);
    });

    // Initial content is sent after the webview's editor reports readiness.
  }

  public async updateTextDocument(document: vscode.TextDocument, newText: string) {
    let cleanedText = newText;
    // Remove <> from links and encode spaces to keep them CommonMark compliant
    cleanedText = cleanedText.replace(/\[([^\]]*)\]\(<([^>]+)>\)/g, (match, p1, p2) => {
      return `[${p1}](${p2.replace(/ /g, '%20')})`;
    });

    const normalize = (str: string) => str.replace(/\r\n/g, '\n');
    if (normalize(document.getText()) === normalize(cleanedText)) return;

    this.lastReceivedText = normalize(cleanedText);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), cleanedText);
    await vscode.workspace.applyEdit(edit);
  }
}
