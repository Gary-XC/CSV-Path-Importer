import * as vscode from 'vscode';
import * as path from 'path';

export function activate(context: vscode.ExtensionContext) {
	console.log('CSV Relative Path Importer is now active!');

	const selector: vscode.DocumentSelector = [
		{ language: 'python' },
		{ notebookType: 'jupyter-notebook' }
	];

	const dropProvider = vscode.languages.registerDocumentDropEditProvider(selector, {
		async provideDocumentDropEdits(document, position, dataTransfer, token) {

			const urlList = await dataTransfer.get('text/uri-list');
			if (!urlList) { return undefined; }

			// Graceful fail for invalid URIs
			let fileUri;
			let filePath = '';
			try {
				const fileUriString = urlList.value.split('\n')[0].trim();
				fileUri = vscode.Uri.parse(fileUriString);
				filePath = fileUri.fsPath;
			} catch (error) {
				return undefined;
			}

			if (!filePath.toLowerCase().endsWith('.csv')) { return undefined; }

			const activeFileDir = path.dirname(document.uri.fsPath);
			let finalPath = path.relative(activeFileDir, filePath);
			finalPath = finalPath.replace(/\\/g, '/');

			if (!finalPath.includes('/')) {
				finalPath = './' + finalPath;
			}

			const config = vscode.workspace.getConfiguration('ds-path-grabber');
			const dropStyle = config.get<string>('dropStyle', 'pandas');

			const cellText = document.getText();
			const leadingNewline = cellText.trim() === '' ? '' : '\n';

			// Gather full text context across all code cells if working inside a Jupyter Notebook
			let fullFileText = cellText;
			if (document.uri.scheme === 'vscode-notebook-cell') {
				const notebook = vscode.workspace.notebookDocuments.find(nd =>
					nd.getCells().some(cell => cell.document.uri.toString() === document.uri.toString())
				);
				if (notebook) {
					fullFileText = notebook.getCells()
						.filter(c => c.kind === vscode.NotebookCellKind.Code)
						.map(c => c.document.getText())
						.join('\n');
				}
			}

			let snippet = '';

			if (dropStyle === 'rawPath') {
				// --- VARIABLE TRACKING FOR RAW PATH MODE ---
				// Scan the entire document for existing file_path_X variables
				const pathRegex = /\bfile_path_(\d+)\b/g;
				let maxPathIndex = 0;
				let pathMatch;

				while ((pathMatch = pathRegex.exec(fullFileText)) !== null) {
					const num = parseInt(pathMatch[1], 10);
					if (num > maxPathIndex) {
						maxPathIndex = num;
					}
				}

				// Check if the baseline base 'file_path' variable name exists unnumbered
				const hasBaseFilePath = /\bfile_path\s*=/.test(fullFileText);
				let pathVarName = 'file_path_1'; // Per user requirement, raw variables strictly start at _1

				if (hasBaseFilePath || maxPathIndex > 0) {
					const nextPathIndex = maxPathIndex > 0 ? maxPathIndex + 1 : 2;
					pathVarName = `file_path_${nextPathIndex}`;
				}

				snippet = `${leadingNewline}${pathVarName} = "${finalPath}"\n`;

			} else {
				// --- MULTI-CASE IMPORT CHECK ---
				const hasPandasAlias = fullFileText.includes('import pandas as pd');
				const hasPandasRaw = fullFileText.includes('import pandas');
				const hasPandas = hasPandasAlias || hasPandasRaw;

				const importBlock = hasPandas ? '' : 'import pandas as pd\nimport numpy as np\n\n';
				const commentBlock = hasPandas ? '' : '# Load dataset\n';

				// Dynamically match the user's import style to prevent runtime NameErrors
				const pandasNamespace = (hasPandasRaw && !hasPandasAlias) ? 'pandas' : 'pd';

				// --- VARIABLE TRACKING FOR PANDAS MODE ---
				const dfRegex = /\bdf_(\d+)\b/g;
				let maxDfIndex = 0;
				let dfMatch;

				while ((dfMatch = dfRegex.exec(fullFileText)) !== null) {
					const num = parseInt(dfMatch[1], 10);
					if (num > maxDfIndex) {
						maxDfIndex = num;
					}
				}

				const hasBaseDf = /\bdf\s*=/.test(fullFileText);
				let dfVarName = 'df'; // Pandas baseline starts clean as 'df'

				if (hasBaseDf || maxDfIndex > 0) {
					const nextDfIndex = maxDfIndex > 0 ? maxDfIndex + 1 : 1;
					dfVarName = `df_${nextDfIndex}`;
				}

				snippet = `${leadingNewline}${importBlock}${commentBlock}${dfVarName} = ${pandasNamespace}.read_csv('${finalPath}')\n${dfVarName}.head()\n`;
			}

			return new vscode.DocumentDropEdit(snippet);
		}
	});

	const switchCommand = vscode.commands.registerCommand('ds-path-grabber.switchStyle', async () => {
		const options = [
			{ label: 'Pandas Boilerplate', value: 'pandas' },
			{ label: 'Raw File Path Variable', value: 'rawPath' }
		];

		const selected = await vscode.window.showQuickPick(options, {
			placeHolder: 'Select your preferred data drop format'
		});

		if (selected) {
			const config = vscode.workspace.getConfiguration('ds-path-grabber');
			await config.update('dropStyle', selected.value, vscode.ConfigurationTarget.Global);
			vscode.window.showInformationMessage(`Drop style updated to: ${selected.label}`);
		}
	});

	context.subscriptions.push(dropProvider, switchCommand);
}

export function deactivate() { }