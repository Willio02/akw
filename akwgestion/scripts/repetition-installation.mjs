// Répétition d'installation, exécutée par le contrôle GitHub (job "Image de
// production") contre l'image et une base MySQL jetable, déjà migrée par
// node dist/migrate.js. Aucune dépendance : Node 22 et la commande docker.
//
// Parcours : santé 200 ; activation refusée sans autorisation ; autorisation
// du condensat par node dist/authorize-activation.js ; activation du
// principal ; connexion ; lecture du tableau de bord ; refus d'une seconde
// autorisation et d'une seconde activation ; redémarrage du conteneur ;
// connexion et tableau de bord à nouveau.
//
// Variables : IMAGE, CONTAINER, BASE_URL, DATABASE_URL (base jetable).
// Le mot de passe du principal est tiré au hasard ici et n'est pas affiché.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const { IMAGE, CONTAINER, BASE_URL, DATABASE_URL } = process.env;
for (const [name, value] of Object.entries({ IMAGE, CONTAINER, BASE_URL, DATABASE_URL }))
  if (!value) throw new Error(`${name} requise`);

const PRINCIPAL = {
  name: "Principal de répétition",
  email: "principal-repetition@exemple.invalid",
  password: randomBytes(18).toString("base64url"),
};

function ok(message) {
  console.log(`✓ ${message}`);
}
function check(condition, message) {
  if (!condition) throw new Error(message);
}

/** Commande d'exploitation dans un conteneur jetable de l'image. */
function operate(args) {
  try {
    const stdout = execFileSync(
      "docker",
      ["run", "--rm", "--network", "host", "-e", "DATABASE_URL", IMAGE, "node", ...args],
      { env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    return { code: 0, output: stdout.trim() };
  } catch (error) {
    return {
      code: error.status ?? 1,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}`.trim(),
    };
  }
}

/** Navigateur minimal : cookies et en-tête CSRF. */
function browser() {
  const jar = new Map();
  async function request(path, init = {}) {
    const headers = { ...(init.headers ?? {}) };
    if (jar.size)
      headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if ((init.method ?? "GET") === "POST") {
      if (!jar.has("__Host-akw-csrf"))
        jar.set("__Host-akw-csrf", randomBytes(32).toString("base64url"));
      headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      headers["x-akw-csrf"] = jar.get("__Host-akw-csrf");
      headers["content-type"] = "application/json";
    }
    const response = await fetch(`${BASE_URL}${path}`, { ...init, headers });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      const expired = attributes.some(a => /max-age=0|expires=thu, 01 jan 1970/i.test(a));
      if (expired || !value) jar.delete(name);
      else jar.set(name, value);
    }
    const text = await response.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: response.status, body };
  }
  // tRPC avec superjson : entrée et sortie dans { json: ... }.
  const mutation = (name, input) =>
    request(`/api/trpc/${name}`, { method: "POST", body: JSON.stringify({ json: input }) });
  const query = name => request(`/api/trpc/${name}`);
  return { request, mutation, query, jar };
}

async function waitListening() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(`${BASE_URL}/api/health`);
      await response.text();
      return response.status;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  throw new Error("le serveur ne répond pas");
}

async function loginAndReadDashboard(label) {
  const visitor = browser();
  const login = await visitor.mutation("auth.login", {
    email: PRINCIPAL.email,
    password: PRINCIPAL.password,
  });
  check(login.status === 200, `${label} : connexion ${login.status}, 200 attendu`);
  check(visitor.jar.has("__Host-akw-session"), `${label} : aucun cookie de session`);
  ok(`${label} : connexion du principal (200, cookie de session)`);
  const me = await visitor.query("auth.me");
  const account = me.body?.result?.data?.json?.account;
  check(
    me.status === 200 && account?.role === "principal" && account?.email === PRINCIPAL.email,
    `${label} : auth.me ne rend pas le principal (${me.status})`
  );
  const dashboard = await visitor.query("business.dashboard");
  const data = dashboard.body?.result?.data?.json;
  check(
    dashboard.status === 200 && data && typeof data === "object",
    `${label} : tableau de bord ${dashboard.status}, 200 attendu`
  );
  ok(`${label} : tableau de bord lu (200, clés : ${Object.keys(data).slice(0, 6).join(", ")})`);
}

async function main() {
  check((await waitListening()) === 200, "santé : 200 attendu avec la base migrée");
  ok("santé : /api/health 200");

  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token, "utf8").digest("hex");
  check(/^[A-Za-z0-9_-]{43}$/.test(token), "jeton : format inattendu");

  const visitor = browser();
  const premature = await visitor.mutation("auth.activatePrincipal", { token, ...PRINCIPAL });
  check(premature.status === 403, `activation sans autorisation : ${premature.status}, 403 attendu`);
  ok("activation refusée tant que le condensat n'est pas autorisé (403)");

  const authorized = operate(["dist/authorize-activation.js", digest]);
  check(authorized.code === 0, `autorisation : code ${authorized.code} — ${authorized.output}`);
  check(!authorized.output.includes(token), "autorisation : le jeton est affiché");
  ok(`autorisation du condensat : ${authorized.output}`);

  const activated = await visitor.mutation("auth.activatePrincipal", { token, ...PRINCIPAL });
  check(activated.status === 200, `activation : ${activated.status}, 200 attendu`);
  check(
    activated.body?.result?.data?.json?.account?.role === "principal",
    "activation : le compte rendu n'est pas le principal"
  );
  ok("activation du principal (200)");

  await loginAndReadDashboard("avant redémarrage");

  const again = operate(["dist/authorize-activation.js", digest]);
  check(again.code === 1, `seconde autorisation : code ${again.code}, 1 attendu`);
  check(
    again.output === "Le principal est déjà initialisé. Aucune nouvelle invitation autorisée.",
    `seconde autorisation : message inattendu — ${again.output}`
  );
  ok(`seconde autorisation refusée (code 1 : ${again.output})`);

  const intruder = browser();
  const second = await intruder.mutation("auth.activatePrincipal", {
    token,
    name: "Second principal",
    email: "second-principal@exemple.invalid",
    password: randomBytes(18).toString("base64url"),
  });
  check(second.status === 403, `seconde activation : ${second.status}, 403 attendu`);
  ok("seconde activation refusée (403)");

  execFileSync("docker", ["restart", CONTAINER], { stdio: "ignore" });
  check((await waitListening()) === 200, "après redémarrage : santé 200 attendue");
  ok("conteneur redémarré : /api/health 200");
  await loginAndReadDashboard("après redémarrage");

  console.log("Répétition d'installation réussie.");
}

main().catch(error => {
  console.error(`::error::Répétition d'installation : ${error.message}`);
  process.exit(1);
});
