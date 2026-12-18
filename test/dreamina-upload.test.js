import test from "node:test";
import assert from "node:assert/strict";
import { awsSignVolcRequest, uploadDreaminaImage, uploadDreaminaVod } from "../src/dreamina-upload.js";
import { dreaminaSignedHeaders } from "../src/dreamina-http.js";

const token = {access_key_id:"fixture",secret_access_key:"test",session_token:"test",space_name:"space"};
const bytes = Buffer.from("123456789");
const auth = "synthetic=fixture";

test("ImageX AWS4 GET 和 POST 对照独立 HMAC 向量，ServiceId 排在 s 前", () => {
  const base = {service:"imagex",token,now:new Date("2026-12-18T12:00:00Z")};
  const get = awsSignVolcRequest({...base, method:"GET",
    url:"https://imagex.bytedanceapi.com/?s=abcdefghijk&Version=2018-08-01&ServiceId=space&FileSize=9&Action=ApplyImageUpload"});
  assert.match(get.Authorization,/SignedHeaders=x-amz-date;x-amz-security-token, Signature=b0658c4e46e8d1c1d9e26cbf02b88103b8d915b94fbefff62eabd9a7fe77b13f$/);
  const post = awsSignVolcRequest({...base,method:"POST",body:JSON.stringify({SessionKey:"unit"}),
    url:"https://imagex.bytedanceapi.com/?ServiceId=space&Version=2018-08-01&Action=CommitImageUpload"});
  assert.match(post.Authorization,/SignedHeaders=x-amz-content-sha256;x-amz-date;x-amz-security-token, Signature=78787914d2ccac596324b75db1cb58743ce11d8ea63fe046f0ee3b334e4edbda$/);
});

function fixture(type, {domain,host="tos-cn-unit.bytedancevod.com",code=2000} = {}) {
  const image = type === "image";
  const service = image ? "imagex" : "vod";
  const calls = [];
  const fetchImpl = async (raw,init) => {
    const {hostname,pathname,searchParams:q} = new URL(raw);
    const h = new Headers(init.headers);
    assert.equal(init.redirect,"error");
    assert.ok(init.signal);
    if (hostname === "jimeng.jianying.com" && pathname === "/mweb/v1/get_upload_token") {
      calls.push("token");
      assert.ok(h.get("cookie") === auth);
      assert.equal(q.get("aid"),"513695");
      assert.equal(h.get("sign"),dreaminaSignedHeaders(pathname,{deviceTime:h.get("device-time")}).sign);
      assert.deepEqual(JSON.parse(init.body),{scene:image ? 2 : 1});
      return Response.json({ret:"0",data:{...token,upload_domain:domain ?? service+".bytedanceapi.com"}});
    }
    assert.equal(h.has("cookie"),false);
    if (hostname === host && pathname === "/upload/v1/store/item") {
      calls.push("upload");
      assert.equal(init.method,"POST");
      assert.equal(h.get("content-crc32"),"cbf43926");
      assert.equal(h.get("content-type"),"application/octet-stream");
      assert.equal(h.get("authorization"),"unit");
      assert.deepEqual(init.body,bytes);
      return Response.json({code});
    }
    assert.equal(hostname,service+".bytedanceapi.com");
    assert.ok(h.get("authorization").includes("/cn-north-1/"+service+"/aws4_request"));
    assert.equal(q.get(image ? "ServiceId" : "SpaceName"),"space");
    assert.equal(q.get("Version"),image ? "2018-08-01" : "2020-11-19");
    calls.push(q.get("Action"));
    if (init.method === "GET") {
      assert.equal(q.get("FileSize"),"9");
      assert.equal(q.get("s").length,11);
      if (!image) {
        assert.equal(q.get("FileType"),type);
        assert.equal(q.get("IsInner"),"1");
      }
      const node = {StoreInfos:[{StoreUri:"store/item",Auth:"unit"}],SessionKey:"unit"};
      return Response.json({Result:image ? {UploadAddress:{...node,UploadHosts:[host]}}
        : {InnerUploadAddress:{UploadNodes:[{...node,UploadHost:host}]}}});
    }
    assert.deepEqual(JSON.parse(init.body),image ? {SessionKey:"unit"} : {SessionKey:"unit",Functions:[]});
    return Response.json({Result:image ? {PluginResult:[{ImageUri:"img",ImageWidth:42,ImageHeight:20,ImageFormat:"png"}]}
      : {Results:[type === "video" ? {Vid:"vid",VideoMeta:{Width:42}} : {Uri:"audio"}]}});
  };
  return {calls,fetchImpl,auth,fileType:type};
}

test("ImageX 上传传输隔离、CRC32 与 Commit 图片尺寸", async () => {
  const mock = fixture("image");
  assert.deepEqual(await uploadDreaminaImage(bytes,mock),{uri:"img",width:42,height:20,format:"png"});
  assert.deepEqual(mock.calls,["token","ApplyImageUpload","upload","CommitImageUpload"]);
});

test("VOD video 与 object 分别保留 Vid、VideoMeta 和 Uri", async () => {
  for (const type of ["video","object"]) {
    const mock = fixture(type);
    assert.deepEqual(await uploadDreaminaVod(bytes,mock),type === "video" ? {vid:"vid",videoMeta:{Width:42}} : {uri:"audio"});
    assert.deepEqual(mock.calls,["token","ApplyUploadInner","upload","CommitUploadInner"]);
  }
});

test("VOD 和 ImageX 接受官网 TOS 节点，新增后缀仍限定 HTTPS 与 tos- 前缀", async () => {
  for (const [type,host] of [
    ["video","tos-d-x-lf.douyin.com"],["image","tos-hl-x.snssdk.com"],["image","tos-d-lf.bytedancevod.com"],
    ["object","tos-test.vodupload.com"],["video","tos-test.bytetos.com"],["image","tos-test.byteeffecttos.com"]
  ]) {
    const mock = fixture(type,{host});
    if (type === "image") await uploadDreaminaImage(bytes,mock);
    else await uploadDreaminaVod(bytes,mock);
    assert.equal(mock.calls[2],"upload");
  }
  for (const host of ["douyin.com","v9.snssdk.com","tos-d-x-lf.douyin.com.invalid","http://tos-hl-x.snssdk.com",
    "user@tos-hl-x.snssdk.com"]) {
    const mock = fixture("video",{host});
    await assert.rejects(uploadDreaminaVod(bytes,mock),/域名/);
    assert.equal(mock.calls.length,2);
  }
});

test("不可信 API、TOS、取消和 CRC 校验失败都不能继续", async () => {
  for (const value of ["127.0.0.1","[::1]","user@imagex.bytedanceapi.com","http://tos-cn-unit.volces.com",
    "a.bytedanceapi.com.invalid","https://tos-cn-unit.volces.com/other","192.168.0.1"]) {
    for (const key of ["domain","host"]) {
      const mock = fixture("image",{[key]:value});
      await assert.rejects(uploadDreaminaImage(bytes,mock),/域名/);
      assert.equal(mock.calls.length,key === "domain" ? 1 : 2);
    }
  }
  const mock = fixture("video",{code:2001});
  await assert.rejects(uploadDreaminaVod(bytes,{...mock,signal:AbortSignal.abort()}),{name:"AbortError"});
  assert.equal(mock.calls.length,0);
  await assert.rejects(uploadDreaminaVod(bytes,mock),/校验/);
  assert.equal(mock.calls.at(-1),"upload");
});
