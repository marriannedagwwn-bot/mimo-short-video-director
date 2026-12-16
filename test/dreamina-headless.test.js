import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { setDreaminaCliRunnerForTests, parseDreaminaHeadlessLoginOutput } from "../src/dreamina-cli.js";
import { startDreaminaLogin, cancelDreaminaLogin, pollDreaminaLogin, canvasAccountStatus } from "../src/libtv-connection.js";
import { dreaminaTaskHistory, dreaminaTaskStatus, withDreaminaDownload } from "../src/dreamina-media.js";

const origin = "https://jimeng.jianying.com";
const url = origin+"/ai-tool/cli-auth?verification_uri="+encodeURIComponent(origin+"/passport/open/scan_user_code/?user_code=FAKE");
const prompt = (uri = url, expires = Date.now()+60_000) => [
  "verification_uri: "+uri, "user_code: FAKE", "device_code: test-only-private", "poll_interval: 1s",
  "expires_at: "+new Date(expires).toISOString()
].join("\n");

test("即梦只接受官方验证页和匹配的嵌套授权码", () => {
  assert.equal(parseDreaminaHeadlessLoginOutput(prompt()).pollMs, 1000);
  for (const unsafe of [url.replace("jimeng.jianying.com","example.org"),url.replace("FAKE","OTHER"),
    url.replace("https%3A%2F%2Fjimeng.jianying.com","https%3A%2F%2Fexample.org")]) {
    assert.throws(()=>parseDreaminaHeadlessLoginOutput(prompt(unsafe)),/无效|不匹配/);
  }
});

test("后台授权无需页面轮询，取消和过期后不能生效，终态和媒体严格匹配", async t => {
  const old=process.env.LIBTV_AUTH_DIR;
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"jm-device-"));
  process.env.LIBTV_AUTH_DIR=dir;
  t.after(async()=>{
    setDreaminaCliRunnerForTests(null);
    if (old===undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR=old;
    await fs.rm(dir,{recursive:true,force:true});
  });
  let polls=0, expired=false, starts=0;
  const credit={user_id:"123",user_name:"测试会员",total_credit:0};
  const task={submit_id:"order1",prompt:"private",gen_status:"fail",fail_reason:"拒绝",
    queue_info:{queue_status:"Finish",queue_idx:0,queue_length:0}};
  setDreaminaCliRunnerForTests(async args=>{
    if (args[0]==="login" && args[1]==="--headless") {
      starts++;
      return {stdout:prompt(url,expired?Date.now()-1000:undefined)};
    }
    if (args[0]==="login" && args[1]==="checklogin") {
      polls++;
      if (polls===1) throw Error("登录尚未完成");
      return {stdout:"OAuth 登录成功。"};
    }
    if (args[0]==="user_credit") return {stdout:JSON.stringify(credit)};
    if (args[0]==="list_task") return {stdout:JSON.stringify([task])};
    if (args[0]==="query_result") {
      const dest=args.find(a=>a.startsWith("--download_dir="))?.slice(15);
      if (dest) {
        const file=path.join(dest,"test.png");
        await fs.writeFile(file,Buffer.from("89504e470d0a1a0a","hex"));
        return {stdout:JSON.stringify({submit_id:"image",gen_status:"success",result_json:{images:[{path:file}]}})};
      }
      return {stdout:JSON.stringify(task)};
    }
    throw Error("unexpected command");
  });
  const {version}=await canvasAccountStatus();
  const flow=await startDreaminaLogin({version});
  assert.ok(flow.qr.startsWith("data:image/gif;"));
  assert.ok(!JSON.stringify(flow).includes("test-only-private"));
  assert.equal((await startDreaminaLogin({version})).flowId,flow.flowId);
  assert.equal(starts,1);
  cancelDreaminaLogin(flow);
  await assert.rejects(pollDreaminaLogin(flow),/取消/);
  expired=true;
  await assert.rejects(startDreaminaLogin({version}),/过期/);
  expired=false;
  const next=await startDreaminaLogin({version});
  await wait(2300);
  assert.equal(polls,2);
  const a=await canvasAccountStatus();
  assert.equal(a.provider,"Dreamina");
  assert.equal(a.balance,0);
  assert.equal((await pollDreaminaLogin({...next,version})).status,"authorized");
  const result=await dreaminaTaskHistory(a);
  assert.equal(result.tasks[0].status,"fail");
  assert.ok(!JSON.stringify(result).includes("private"));
  const failed=await dreaminaTaskStatus({...a,submitId:"order1"});
  assert.match(failed.failure,/拒绝/);
  assert.equal(failed.queueStatus,"Finish");
  assert.equal(failed.queueIndex,0);
  await assert.rejects(dreaminaTaskStatus({...a,submitId:"other"}),/不匹配/);
  await assert.rejects(dreaminaTaskHistory({version}),/账号已变化/);
  await withDreaminaDownload({...a,submitId:"image",kind:"image"},async({handle,type,size})=>{
    assert.equal(type,"image/png");
    assert.equal(size,8);
    assert.equal((await handle.readFile()).length,8);
  });
});
