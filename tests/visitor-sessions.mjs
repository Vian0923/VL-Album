import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

export async function verifyVisitorSessions({ service, options, oldWorker, newWorker, bindings, legacyDirect = false }) {
  const window = 15 * 60 * 1000;
  const now = Math.floor(Date.now() / window) * window + 1000;
  const at = (code, time) => `Date.now = () => ${time};\n` + code;
  const directory = "visitor-sessions";
  const { mf, url } = await service(at(oldWorker, now), directory);
  const ownerOnly = { OWNER_PASSWORD: bindings.OWNER_PASSWORD };
  const port = Number(new URL(url).port);
  const configure = (variables, time = now) => mf.setOptions({
    ...options(at(newWorker, time), directory, variables),
    port,
  });
  const post = (path, { body, cookie, origin = url } = {}) => mf.dispatchFetch(url + path, {
    method: "POST",
    headers: { Origin: origin, ...(cookie && { Cookie: cookie }) },
    body,
    redirect: "manual",
  });
  const login = (password) => post("/session", { body: new URLSearchParams({ password }) });
  const read = (path, cookie) => mf.dispatchFetch(url + path, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
  });
  const portal = async (direct) => {
    const response = await read("/login");
    assert.equal(response.status, 200);
    assert.equal((await response.text()).includes('action="/visitor"'), direct);
  };
  const cookie = (response, role) => {
    assert.equal(response.status, 303);
    const value = response.headers.get("Set-Cookie");
    assert.ok(value.startsWith(`__Host-vl=${role}.`));
    for (const flag of ["Path=/", "Secure", "HttpOnly", "SameSite=Strict", "Max-Age=43200"])
      assert.ok(value.split("; ").includes(flag), flag);
    return value.split(";")[0];
  };
  const role = async (session, expected) => {
    const response = await read("/api/session", session);
    assert.equal(response.status, expected ? 200 : 401);
    if (expected) assert.equal((await response.json()).role, expected);
  };
  const directDenied = async () => {
    const response = await post("/visitor");
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("Set-Cookie"), null);
  };
  const readOnly = async (session) => {
    await role(session, "reader");
    assert.equal((await read("/api/head", session)).status, 200);
    assert.equal((await read("/ui", session)).status, 403);
    const id = "0".repeat(32);
    for (const path of ["/install", "/ui/activate", "/api/commit", "/api/catalog", `/api/stage/${id}/${id}/0`])
      assert.equal((await post(path, { cookie: session })).status, 403, path);
  };

  // The legacy worker creates the disposable D1 and signs its original owner session.
  const legacyOwner = cookie(await login(bindings.OWNER_PASSWORD), "owner");
  const legacyReader = cookie(
    legacyDirect ? await post("/visitor") : await login(bindings.VISITOR_PASSWORD),
    "reader",
  );
  await configure({ ...bindings, VISITOR_ENTRY: "password" });
  await portal(false);
  await directDenied();
  await role(legacyReader);
  await role(legacyOwner, "owner");
  await readOnly(cookie(await login(bindings.VISITOR_PASSWORD), "reader"));

  await configure(ownerOnly);
  await portal(true);
  await role(legacyOwner, "owner");
  await readOnly(cookie(await post("/visitor"), "reader"));
  const acrossOrigins = await post("/visitor", { origin: "https://example.invalid" });
  assert.equal(acrossOrigins.status, 403);
  assert.equal(acrossOrigins.headers.get("Set-Cookie"), null);
  const openReader = cookie(await post("/visitor"), "reader");

  for (const blank of ["", "   "]) {
    await configure({ ...ownerOnly, VISITOR_PASSWORD: blank });
    await portal(true);
    await role(openReader, "reader");
  }
  await configure({ ...ownerOnly, VISITOR_ENTRY: "button" });
  await portal(true);
  await role(openReader, "reader");

  for (const config of [
    { VISITOR_ENTRY: "password" },
    { VISITOR_ENTRY: "password", VISITOR_PASSWORD: "" },
    { VISITOR_ENTRY: "typo" },
    { VISITOR_PASSWORD: "too-short" },
    { VISITOR_PASSWORD: ownerOnly.OWNER_PASSWORD },
  ]) {
    await configure({ ...ownerOnly, ...config });
    await portal(false);
    await directDenied();
    await role(openReader);
    await role(legacyOwner, "owner");
    cookie(await login(bindings.OWNER_PASSWORD), "owner");
  }
  await configure({ VISITOR_PASSWORD: bindings.VISITOR_PASSWORD });
  assert.equal((await read("/login")).status, 503);

  // The configured password protects direct entry even without the legacy switch,
  // and even if an older deployment explicitly requested a button.
  for (const legacy of [{}, { VISITOR_ENTRY: "password" }, { VISITOR_ENTRY: "button" }]) {
    await configure({ ...bindings, ...legacy });
    await portal(false);
    await directDenied();
    await role(openReader);
    await readOnly(cookie(await login(bindings.VISITOR_PASSWORD), "reader"));
  }
  await configure(bindings);
  const protectedReader = cookie(await login(bindings.VISITOR_PASSWORD), "reader");
  const owner = cookie(await login(bindings.OWNER_PASSWORD), "owner");
  const db = await mf.getD1Database("DB");
  const hits = async () => (await mf.getD1Database("DB")).prepare("SELECT hits FROM vl_limits").first("hits");
  const wrong = randomBytes(24).toString("hex");
  assert.equal((await login(wrong)).status, 401);
  await db.prepare("UPDATE vl_limits SET hits=14").run();
  cookie(await login(bindings.VISITOR_PASSWORD), "reader");
  assert.equal(await hits(), 14);
  cookie(await login(bindings.OWNER_PASSWORD), "owner");
  assert.equal(await hits(), 0);
  const [reader, failed] = await Promise.all([login(bindings.VISITOR_PASSWORD), login(wrong)]);
  cookie(reader, "reader");
  assert.equal(failed.status, 401);
  assert.equal(await hits(), 1);
  await db.prepare("UPDATE vl_limits SET hits=14").run();
  assert.equal((await login(wrong)).status, 401);
  for (const password of [bindings.VISITOR_PASSWORD, bindings.OWNER_PASSWORD, wrong]) {
    const denied = await login(password);
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get("Set-Cookie"), null);
  }
  await configure(ownerOnly);
  cookie(await post("/visitor"), "reader");
  assert.equal(await hits(), 15);
  assert.equal((await login(bindings.OWNER_PASSWORD)).status, 429);
  await role(protectedReader);
  await configure(bindings, now + window);
  cookie(await login(bindings.OWNER_PASSWORD), "owner");

  for (const session of [owner, protectedReader]) {
    const logout = await post("/logout", { cookie: session });
    assert.equal(logout.status, 303);
    assert.equal(logout.headers.get("Location"), "/login");
    assert.ok(logout.headers.get("Set-Cookie").startsWith("__Host-vl=;"));
    assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
  }
  await role(null);
  const rotated = { ...bindings, VISITOR_PASSWORD: randomBytes(24).toString("hex") };
  await configure(rotated);
  await role(protectedReader);
  await role(owner, "owner");
  const rotatedReader = cookie(await login(rotated.VISITOR_PASSWORD), "reader");
  await configure({ ...rotated, OWNER_PASSWORD: randomBytes(24).toString("hex") });
  await role(rotatedReader);
  await role(owner);
  await configure(rotated, now + 12 * 60 * 60 * 1000);
  await role(rotatedReader);
  await role(owner);
  console.log("PASS visitor modes, old owner session, browser cookie attributes, protected APIs, rotation, expiry and atomic login limits");
}
