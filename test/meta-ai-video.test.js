import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";

test("Meta AI single-shot task binds the confirmed reference and returns a playable candidate", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "meta-director-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const keyDir = path.join(home, "Library/Application Support/MuseLocalVideo");
  await fs.mkdir(keyDir, {recursive:true});
  await fs.writeFile(path.join(keyDir, "local-api-key"), "test-only");
  const clip = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=96x54:r=2:d=1", "-c:v", "mpeg4", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"]);
  let submissions = 0, payload;
  const bridge = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer test-only") return res.writeHead(401).end();
    if (req.url === "/status") return res.end(JSON.stringify({service:"muse-local-video", mode:"selected_tab", browser:"ready", referenceUpload:true}));
    if (req.url === "/jobs" && req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      payload = JSON.parse(Buffer.concat(chunks));
      submissions++;
      return res.end(JSON.stringify({id:payload.requestId,state:"preparing"}));
    }
    if (req.url === "/jobs/" + payload?.requestId) return res.end(JSON.stringify({id:payload.requestId,state:"done"}));
    if (req.url === "/jobs/" + payload?.requestId + "/video") return res.writeHead(200, {"content-type":"video/mp4","content-length":clip.length}).end(clip);
    res.writeHead(404).end();
  });
  await new Promise(resolve => bridge.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => bridge.close(resolve)));
  const runtime = await createStoryboardRuntime({env:{HOME:home,MUSE_LOCAL_PORT:String(bridge.address().port)}});
  t.after(runtime.close);
  const { api, wait, run, variant } = runtime;
  const plan = await wait((await api("/api/tasks/create", {...run, kind:"animationPlan", input:{variantId:variant.id, creatorProfile:runtime.input.creatorProfile, animationPlanVersion:"4.0",targetAspectRatio:"16:9",backgroundMusicEnabled:false}})).task);
  assert.equal(plan.status, "completed");
  const { lineage } = (await api("/api/production/run/load", {...run, includeContent:false})).latestArtifacts[`animationPlan:${variant.id}`];
  const setting = {provider:"MetaAI",model:"meta-ai-web-video"};
  const current = (await api("/api/production/run/load",{...run,includeContent:true})).latestArtifacts;
  const upstream = Object.fromEntries(["visualGuardrails", "creativeBrief", "referenceAnalysis", "sourceScriptReconstruction"].map(k => [k,current[k].content]));
  const created = await api("/api/tasks/create", {...run,kind:"shotVideo",input:{
    ...upstream,creatorProfile:runtime.input.creatorProfile,variantId:variant.id,shotId:"A01",generationMode:"all_reference", modelOverrides:{shotVideo:setting}, aspectRatio:"16:9", animationPromptSchemaVersion:"4.0",
    productionContext:{...run,planArtifactId:lineage.artifactId,planRevision:lineage.revision,planDigest:lineage.contentDigest,mediaNamespace:lineage.mediaNamespace},
    promptOverride:"阿岚抱起小猫。",referenceAssets:[{mediaType:"image",name:"private.png",dataUrl:"data:image/png;base64,AA==",source:"upload"}]
  }});
  assert.deepEqual(created.task.modelSnapshot.shotVideo, setting);
  const task = await wait(created.task);
  assert.equal(task.status,"completed",JSON.stringify(task.error));
  const {latestArtifacts} = await api("/api/production/run/load",{...run,includeContent:true});
  const shot = Object.values(latestArtifacts).find(e => e.lineage.artifactId.startsWith("shotVideo:"));
  const candidate = shot.content.result.videos[0];
  assert.equal(candidate.receipt.providerTaskId, payload.requestId);
  assert.equal(candidate.measuredWidth, 96);
  assert.equal(candidate.measuredHeight, 54);
  assert.match(payload.prompt,/16:9[\s\S]*阿岚抱起小猫/);
  assert.deepEqual(payload.references,[{name:"ref-1.png",type:"image/png",data:"AA=="}]);
  assert.equal(submissions,1);
});
