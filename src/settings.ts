import { type App, Notice, PluginSettingTab, SecretComponent, Setting } from "obsidian";
import type LinearPlugin from "./main";
import type { PillSettings } from "./pill";

export interface LinearSettings extends PillSettings {
	/** Name of the secret in Obsidian's keychain holding the Linear API key. */
	apiKeySecret: string;
	workspaceUrlKey: string;
	workspaceName: string;
	/** Team keys seen in the workspace; only these prefixes are auto-linked. */
	teamKeys: string[];
}

export const DEFAULT_SETTINGS: LinearSettings = {
	apiKeySecret: "linear-api-key",
	workspaceUrlKey: "",
	workspaceName: "",
	teamKeys: [],
	showTitles: true,
	hoverCards: true,
	clickAction: "panel",
};

export class LinearSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: LinearPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		const key = new Setting(containerEl)
			.setName("API key")
			.setDesc(
				createFragment((f) => {
					f.appendText("A Linear personal API key, kept in Obsidian's keychain. Create one under ");
					f.createEl("a", { text: "Settings › Security & access", href: "https://linear.app/settings/account/security" });
					f.appendText(".");
				}),
			)
			.addComponent((el) =>
				new SecretComponent(this.app, el).setValue(s.apiKeySecret).onChange(async (value) => {
					s.apiKeySecret = value ?? "";
					await this.plugin.saveSettings();
					this.plugin.client.clear();
					await this.plugin.syncWorkspace(true);
					this.display();
				}),
			);
		void key;

		const status = new Setting(containerEl).setName("Workspace");
		if (s.workspaceName) {
			status.setDesc(`${s.workspaceName} · linking ${s.teamKeys.length ? s.teamKeys.map((k) => `${k}-123`).join(", ") : "no teams"}`);
		} else {
			status.setDesc(this.plugin.client.hasKey ? "Not synced yet." : "Add an API key to connect.");
		}
		status.addButton((b) =>
			b.setButtonText("Sync teams").onClick(async () => {
				b.setDisabled(true);
				await this.plugin.syncWorkspace(true);
				this.display();
			}),
		);

		new Setting(containerEl).setName("Display").setHeading();

		new Setting(containerEl)
			.setName("Show issue titles")
			.setDesc("Show each issue's title next to its identifier. Pasted Linear URLs always show their title.")
			.addToggle((t) =>
				t.setValue(s.showTitles).onChange(async (v) => {
					s.showTitles = v;
					await this.plugin.saveSettings();
					this.plugin.refreshEverywhere();
				}),
			);

		new Setting(containerEl)
			.setName("Hover cards")
			.setDesc("Show the issue's status, priority and assignee when hovering a reference.")
			.addToggle((t) =>
				t.setValue(s.hoverCards).onChange(async (v) => {
					s.hoverCards = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName("Clicking an issue")
			.setDesc("⌘/Ctrl-click does the other.")
			.addDropdown((d) =>
				d
					.addOptions({ panel: "Previews it in the side panel", linear: "Opens it in Linear" })
					.setValue(s.clickAction)
					.onChange(async (v) => {
						s.clickAction = v as LinearSettings["clickAction"];
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl).addButton((b) =>
			b.setButtonText("Clear issue cache").onClick(() => {
				this.plugin.client.clear();
				this.plugin.refreshEverywhere();
				new Notice("Linear cache cleared");
			}),
		);
	}
}
