// Démarre le vrai serveur AKW (server/_core/index.ts) dans un processus à part,
// sur un port libre, pour des tests HTTP réels.
import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "../..");
const tsx = path.join(
  app,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tsx.CMD" : "tsx"
);

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

export type StartResult =
  | { kind: "listening"; url: string; stop: () => Promise<void>; output: () => string }
  | { kind: "exited"; code: number | null; output: string };

/**
 * Lance le serveur avec `env` ajouté à l'environnement courant. Rend la main
 * dès qu'il écoute, ou dès qu'il s'arrête de lui-même.
 */
export async function startRealServer(
  env: Record<string, string | undefined>,
  timeoutMs = 20_000
): Promise<StartResult> {
  const port = await freePort();
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    ...env,
    PORT: String(port),
  };
  for (const [key, value] of Object.entries(childEnv))
    if (value === undefined) delete childEnv[key];

  const child: ChildProcess = spawn(tsx, ["server/_core/index.ts"], {
    cwd: app,
    env: childEnv,
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout!.on("data", chunk => (output += chunk));
  child.stderr!.on("data", chunk => (output += chunk));

  const stop = () =>
    new Promise<void>(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", () => resolve());
      if (process.platform === "win32" && child.pid)
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
      else child.kill("SIGTERM");
    });

  return new Promise<StartResult>((resolve, reject) => {
    const timer = setTimeout(async () => {
      await stop();
      reject(new Error(`serveur ni démarré ni arrêté après ${timeoutMs} ms :\n${output}`));
    }, timeoutMs);
    const onData = () => {
      if (output.includes(`Server listening on port ${port}`)) {
        clearTimeout(timer);
        child.stdout!.off("data", onData);
        resolve({
          kind: "listening",
          url: `http://127.0.0.1:${port}`,
          stop,
          output: () => output,
        });
      }
    };
    child.stdout!.on("data", onData);
    child.once("exit", code => {
      clearTimeout(timer);
      resolve({ kind: "exited", code, output });
    });
  });
}
