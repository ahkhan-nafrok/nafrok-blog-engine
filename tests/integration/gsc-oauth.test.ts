import { afterAll, afterEach, expect, it, vi } from "vitest";
import { getDb, closeClient } from "../helpers/integration-db";
import { connect, accessToken, connectionDate, scope } from "@/lib/gsc-oauth";
afterAll(closeClient);
afterEach(() => {
  vi.unstubAllGlobals();
});
const config = {
  clientId: "test.apps.googleusercontent.com",
  secret: "test-secret-test-secret",
  redirect: "https://engine.example/api/gsc/callback",
};
it("only replaces verified grants, encrypts and refreshes them without returning raw errors", async () => {
  const db = await getDb();
  const grant = { access_token: "short", refresh_token: "private-refresh-token", scope };
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(grant))
    .mockResolvedValueOnce(
      Response.json({ siteUrl: "sc-domain:nafrok.com", permissionLevel: "siteOwner" }),
    )
    .mockResolvedValueOnce(Response.json({ ...grant, refresh_token: "bad" }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ access_token: "fresh", scope }))
    .mockResolvedValueOnce(new Response("private-error", { status: 400 }));
  vi.stubGlobal("fetch", mock);
  expect(await connect(db, "nafrok", config, "code", "verifier")).toBe("connected");
  expect(await connectionDate(db, "nafrok")).toBeInstanceOf(Date);
  const saved = await db.collection("searchConsoleGrants").findOne({});
  expect(JSON.stringify(saved)).not.toContain(grant.refresh_token);
  expect(await connect(db, "nafrok", config, "code", "verifier")).toBe("property");
  expect(await db.collection("searchConsoleGrants").findOne({})).toEqual(saved);
  expect(await accessToken(db, "nafrok", config)).toBe("fresh");
  expect(mock.mock.calls[4]![1].body.get("refresh_token")).toBe(grant.refresh_token);
  await expect(accessToken(db, "nafrok", config)).rejects.toThrow(
    /^Google OAuth HTTP 400\. Check credentials or reconnect in Dashboard\.$/,
  );
  await expect(accessToken(db, "nafrok", { ...config, secret: "other-secret" })).rejects.toThrow(
    "Reconnect",
  );
  await expect(accessToken(db, "other", config)).rejects.toThrow("Connect Google");
});
