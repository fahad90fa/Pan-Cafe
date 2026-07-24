import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface OperatorConfig {
  serverUrl: string;
}

function configPath(): string {
  return path.join(app.getPath('userData'), 'operator-config.json');
}

export function loadConfig(): OperatorConfig | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Partial<OperatorConfig>;
    return parsed.serverUrl ? { serverUrl: parsed.serverUrl } : null;
  } catch {
    return null;
  }
}

export function saveConfig(config: OperatorConfig): void {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}
