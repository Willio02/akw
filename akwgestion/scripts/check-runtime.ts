import assert from "node:assert/strict";

const base = process.env.AKW_CHECK_BASE_URL ?? "http://127.0.0.1:3000";
const unwrap = (body: any) => body?.[0]?.result?.data?.json;
async function run() {
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const routes = await fetch(`${base}/manus-routes.json`);
  assert.equal(routes.status, 200);
  const manifest = await routes.json();
  assert(Array.isArray(manifest.routes));
  assert(manifest.routes.some((r: any) => r.path === "/installation"));
  assert(manifest.routes.some((r: any) => r.path === "/affaires/:id"));
  const anon = await fetch(`${base}/api/trpc/auth.me?batch=1&input=%7B%7D`);
  const me = unwrap(await anon.json());
  assert.equal(me.account, null);
  assert(me.csrf);
  const noAccess = await fetch(
    `${base}/api/trpc/business.dashboard?batch=1&input=%7B%7D`
  );
  const denied = await noAccess.json();
  assert.equal(denied[0].error.json.data.code, "UNAUTHORIZED");
  const crossSite = await fetch(`${base}/api/trpc/auth.logout?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ 0: { json: null } }),
  });
  const csrfDenied = await crossSite.json();
  assert.equal(csrfDenied[0].error.json.data.code, "FORBIDDEN");
  const cookies = anon.headers
    .getSetCookie()
    .map(cookie => cookie.split(";")[0])
    .join("; ");
  // A negative check: this token was never authorized, so no account is created.
  const invitation = await fetch(
    `${base}/api/trpc/auth.activatePrincipal?batch=1`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookies,
        "x-akw-csrf": me.csrf,
      },
      body: JSON.stringify({
        0: {
          json: {
            token: "Z".repeat(43),
            name: "Contrôle négatif",
            email: "unit@example.invalid",
            password: "unit-test-password",
          },
        },
      }),
    }
  );
  const invitationDenied = await invitation.json();
  assert.equal(invitationDenied[0].error.json.data.code, "FORBIDDEN");
  console.log({
    serveurPret: true,
    manifestRoutes: true,
    visiteurSansDonnees: true,
    mutationSansCsrfRefusee: true,
    activationSansInvitationAutoriseeRefusee: true,
    principalInitialise: me.ready,
  });
}
run().catch(() => {
  console.error(
    "Le contrôle du fonctionnement a échoué ; aucune valeur protégée n’est affichée."
  );
  process.exit(1);
});
