import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {
  canvasAccountStatus,
  connectLovartAccount,
  disconnectCanvasAccount,
  finishLibTvLogin,
  libTvCatalog,
  startLibTvLogin,
  switchCanvasAccount
} from "../src/libtv-connection.js";
import {readLovartAccount} from "../tools/libtv-credit-extension/lovart-account.js";

test("分槽凭证支持热切换、原子换号、在途 OAuth 作废与按平台退出回退", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-account-"));
  const original = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = dir;
  t.after(async () => {
    if (original === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = original;
    await fs.rm(dir, {recursive:true, force:true});
  });

  const token = Promise.withResolvers(), requested = Promise.withResolvers();
  let tokenCall = 0;
  t.mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("/tools/catalog")) return Response.json({code:0,data:{tools:[
      {category:"IMAGE",name:"generate_image_test",display_name:"示例图片模型"}]}});
    if (url.endsWith("/register")) return Response.json({client_id:"test"});
    assert.ok(url.endsWith("/token"));
    tokenCall++;
    if (tokenCall === 1) {
      requested.resolve();
      return token.promise;
    }
    return Response.json({access_token:"libtv-token-" + tokenCall, refresh_token:"libtv-refresh-" + tokenCall, expires_in:3600});
  });

  // 1. 初始为空
  const old = await canvasAccountStatus();
  assert.equal(old.provider, null);
  assert.deepEqual(old.saved, {LibTV:null, Lovart:null, Dreamina:null});

  // 2. 退出作废在途 OAuth 回调
  const login = new URL(await startLibTvLogin(4173));
  const finish = finishLibTvLogin(new URLSearchParams({state:login.searchParams.get("state"), code:"test"}));
  await requested.promise;
  const signedOut = await disconnectCanvasAccount(old.version);
  token.resolve(Response.json({access_token:"stale"}));
  await assert.rejects(finish, {code:"CANVAS_ACCOUNT_CHANGED"});
  assert.equal((await canvasAccountStatus()).provider, null);

  // 3. 连接 Lovart（校验非法参数拒绝）
  await assert.rejects(connectLovartAccount({version:signedOut.version, account:"", user:"id"}));
  const lovartConnected = await connectLovartAccount({version:signedOut.version, user:"id", account:"昵称"});
  assert.deepEqual(lovartConnected, {
    version: lovartConnected.version,
    provider: "Lovart",
    user: "id",
    account: "昵称",
    generationAuthorized: false,
    lovartCatalog: {connected:true, images:[{id:"generate_image_test",name:"示例图片模型",premium:false}], videos:[]},
    saved: {
      LibTV: null,
      Lovart: {connected:true, user:"id", account:"昵称", generationAuthorized:false},
      Dreamina: null
    }
  });
  assert.equal((await libTvCatalog()).connected, false);
  // 旧 version 不能发起登录、切换或退出
  await assert.rejects(startLibTvLogin(4173, signedOut.version), {code:"CANVAS_ACCOUNT_CHANGED"});
  await assert.rejects(disconnectCanvasAccount(signedOut.version), {code:"CANVAS_ACCOUNT_CHANGED"});
  await assert.rejects(switchCanvasAccount({version:signedOut.version, provider:"LibTV"}), {code:"CANVAS_ACCOUNT_CHANGED"});

  // 4. 在 Lovart 已登录时直接连接 LibTV（不需先退出，且保留 Lovart 凭证）
  const libtvLoginUrl = new URL(await startLibTvLogin(4173, lovartConnected.version));
  await finishLibTvLogin(new URLSearchParams({state:libtvLoginUrl.searchParams.get("state"), code:"ok"}));
  const afterLibtv = await canvasAccountStatus();
  assert.equal(afterLibtv.provider, "LibTV");
  assert.equal(afterLibtv.saved.LibTV.connected, true);
  assert.deepEqual(afterLibtv.saved.Lovart, {connected:true, user:"id", account:"昵称", generationAuthorized:false});
  assert.equal((await fs.stat(path.join(dir, "authorization.json"))).mode & 0o777, 0o600);

  // 5. 热切回 Lovart，再热切回 LibTV，双方凭证都不丢失
  const switchedLovart = await switchCanvasAccount({version:afterLibtv.version, provider:"Lovart"});
  assert.equal(switchedLovart.provider, "Lovart");
  assert.equal(switchedLovart.account, "昵称");
  assert.equal(switchedLovart.saved.LibTV.connected, true);

  // 6. Lovart 原子换号：直接连接另一个 Lovart 账号，覆盖 Lovart 且仍保留 LibTV
  const lovartAlt = await connectLovartAccount({version:switchedLovart.version, user:"other", account:"另一个"});
  assert.equal(lovartAlt.provider, "Lovart");
  assert.equal(lovartAlt.user, "other");
  assert.equal(lovartAlt.account, "另一个");
  assert.equal(lovartAlt.saved.LibTV.connected, true);

  // 7. 退出当前 Lovart 后自动回退到已保存的 LibTV；再退出 LibTV 后彻底清空文件
  const afterLogoutLovart = await disconnectCanvasAccount(lovartAlt.version, "Lovart");
  assert.equal(afterLogoutLovart.provider, "LibTV");
  assert.equal(afterLogoutLovart.saved.Lovart, null);
  assert.equal(afterLogoutLovart.saved.LibTV.connected, true);

  const allCleared = await disconnectCanvasAccount(afterLogoutLovart.version, "LibTV");
  assert.equal(allCleared.provider, null);
  assert.deepEqual(allCleared.saved, {LibTV:null, Lovart:null, Dreamina:null});
  assert.deepEqual(await fs.readdir(dir), []);
});

test("兼容旧版单槽 authorization.json 自动迁移读取", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-account-legacy-"));
  const original = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = dir;
  t.after(async () => {
    if (original === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = original;
    await fs.rm(dir, {recursive:true, force:true});
  });
  t.mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("/tools/catalog")) return Response.json({code:0,data:{tools:[]}});
    throw new Error("unexpected fetch " + url);
  });
  await fs.writeFile(path.join(dir, "authorization.json"), JSON.stringify({
    provider: "Lovart",
    user: "legacy-u",
    account: "旧版账号",
    keys: {accessKey:"ak_123", secretKey:"sk_456"}
  }), {mode:0o600});

  const status = await canvasAccountStatus();
  assert.equal(status.provider, "Lovart");
  assert.equal(status.account, "旧版账号");
  assert.equal(status.generationAuthorized, true);
  assert.deepEqual(status.saved, {
    LibTV: null,
    Lovart: {connected:true, user:"legacy-u", account:"旧版账号", generationAuthorized:true},
    Dreamina: null
  });
});

test("Lovart 首次异步加载后读取同一官网账号，零余额、未知积分和换号分别处理", async () => {
  let id = "person", account = {attr:{totalPower:3, usedPower:3}}, creditsRead = 0, changeDuringRead = false;
  const mockModules = {
    548997:{u:async () => ({code:id ? 0 : 401, data:{uuid:id,nickname:"昵称"}})},
    687170:{default:{getUserInfoByToken:"profile"}},
    666771:{l:async () => { creditsRead++; if (changeDuringRead) id = "new"; return account; }}
  };
  let factory;
  const context = vm.createContext({location:{origin:"https://www.lovart.ai"}, window:{TURBOPACK:{
    push(chunk) {
      if (chunk.length === 3) factory = chunk[2];
      else queueMicrotask(() => factory({i:index => mockModules[index]}));
    }
  }}});
  const query = vm.runInContext("(" + readLovartAccount.toString() + ")", context);
  assert.equal((await query(null)).balance, 0);
  assert.ok((await query("other")).error);
  assert.equal(creditsRead, 1);
  account = {attr:{totalPower:3}};
  const missing = await query(id);
  assert.equal(missing.balance, undefined);
  assert.equal(missing.user, id);
  assert.ok(missing.error);
  changeDuringRead = true;
  assert.equal((await query(id)).user, undefined);
  id = null;
  assert.equal((await query(null)).waiting, true);
});
