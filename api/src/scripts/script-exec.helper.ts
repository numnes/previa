import { existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { spawn, execFile } from 'child_process';
import { promisify } from 'util';
import type { EnvVarsMap } from '../common/env-vars.util';

const execFileAsync = promisify(execFile);
const MAX_OUTPUT = 400_000;

export type ScriptRunResult = {
  exitCode: number;
  output: string;
  timedOut: boolean;
};

function scriptRoot(workRoot: string, slug: string): string {
  return join(workRoot, '.previa-state', 'scripts', slug);
}

export async function writeScriptFiles(
  workRoot: string,
  slug: string,
  source: string,
): Promise<{ dir: string; file: string }> {
  const dir = scriptRoot(workRoot, slug);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'script.ts');
  await writeFile(file, source, 'utf8');
  // ESM so scripts can use top-level await and import without a local tsconfig.
  await writeFile(
    join(dir, 'package.json'),
    `${JSON.stringify({ type: 'module', private: true }, null, 2)}\n`,
    'utf8',
  );
  return { dir, file };
}

function resolveTsxBin(): string {
  const candidates = [
    join(process.cwd(), 'node_modules', '.bin', 'tsx'),
    join(process.cwd(), 'api', 'node_modules', '.bin', 'tsx'),
  ];
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return 'tsx';
}

function childEnv(scriptEnv: EnvVarsMap): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    USER: process.env.USER,
    LANG: process.env.LANG,
    TZ: process.env.TZ,
    NODE_ENV: 'production',
  };
  for (const [k, v] of Object.entries(scriptEnv)) {
    env[k] = v;
  }
  return env;
}

async function killProcessTree(pid: number, signal: 'TERM' | 'KILL'): Promise<void> {
  try {
    const { stdout } = await execFileAsync('pgrep', ['-P', String(pid)]);
    const children = stdout
      .split(/\s+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 1);
    for (const child of children) {
      await killProcessTree(child, signal);
    }
  } catch {
    // no children
  }
  try {
    process.kill(pid, signal);
  } catch {
    // already gone
  }
}

export async function runTypeScriptScript(opts: {
  workRoot: string;
  slug: string;
  source: string;
  envVars: EnvVarsMap;
  timeoutMs: number;
  onOutput?: (output: string) => void | Promise<void>;
}): Promise<ScriptRunResult> {
  const { dir, file } = await writeScriptFiles(opts.workRoot, opts.slug, opts.source);
  const tsx = resolveTsxBin();
  const timeoutMs = Math.max(5_000, opts.timeoutMs);

  return await new Promise((resolve, reject) => {
    const child = spawn(tsx, [file], {
      cwd: dir,
      env: childEnv(opts.envVars),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    let timedOut = false;
    let persistTimer: NodeJS.Timeout | null = null;

    const flush = () => {
      persistTimer = null;
      void opts.onOutput?.(output);
    };
    const append = (chunk: Buffer | string) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
      if (!persistTimer) persistTimer = setTimeout(flush, 400);
    };

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      void Promise.resolve(opts.onOutput?.(output)).finally(() => {
        resolve({ exitCode, output, timedOut });
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      output += `\n[previa] Script timed out after ${Math.round(timeoutMs / 1000)}s\n`;
      if (child.pid) {
        void killProcessTree(child.pid, 'TERM').then(() =>
          setTimeout(() => {
            if (child.pid) void killProcessTree(child.pid, 'KILL');
          }, 1500),
        );
      }
    }, timeoutMs);

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code, signal) => {
      const exitCode =
        timedOut ? 124 : code ?? (signal ? 1 : 0);
      finish(exitCode);
    });
  });
}
