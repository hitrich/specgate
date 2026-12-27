import { spawn } from 'node:child_process';

export function openInBrowser(url: string): boolean {
  try {
    let command: string;
    let args: string[];

    if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else {
      command = 'xdg-open';
      args = [url];
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => {
      // Ignore browser launch failures in headless environments.
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
