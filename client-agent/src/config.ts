import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface AgentConfig {
  serverUrl: string;
  deviceId: string;
  deviceKey: string;
  computerName: string;
  cafeName: string;
}

function configPath(): string {
  return path.join(app.getPath('userData'), 'agent-config.json');
}

export function loadConfig(): AgentConfig | null {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AgentConfig>;
    if (parsed.serverUrl && parsed.deviceId && parsed.deviceKey) {
      return parsed as AgentConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveConfig(config: AgentConfig): void {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  // Restrictive permissions: the device key is a credential.
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), { mode: 0o600 });
}
