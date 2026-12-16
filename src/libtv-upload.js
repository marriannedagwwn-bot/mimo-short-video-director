import {createHash} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";

const base="https://bridge.liblib.art/gateway/oss-server-api/oss-service/api/oss/pre-sign/";
const audit="https://api.liblib.tv/api/community/";
const partSize=5*1024*1024;
const formats={"image/png":"png","image/jpeg":"jpg","image/webp":"webp","video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm",
  "audio/mpeg":"mp3","audio/mp3":"mp3","audio/mp4":"m4a","audio/wav":"wav","audio/x-wav":"wav","audio/aac":"aac","audio/ogg":"ogg"};

async function put(url,bytes,signal,mime) {
  const dest=new URL(url);
  if (dest.protocol!=="https:" || dest.username || dest.password || !dest.hostname.endsWith(".aliyuncs.com"))
    throw Error("LibTV 上传地址无效。");
  const r=await fetch(dest,{method:"PUT",redirect:"error",body:bytes,signal,headers:mime ? {"Content-Type":mime} : {}});
  if (!r.ok) throw Error("LibTV 上传失败，HTTP "+r.status);
  await r.arrayBuffer();
}

async function verify(url,type,post,signal) {
  if (type==="image") {
    const data=await post(audit+"image/verify",{urlList:[url]});
    if (![false,0].includes(data.list?.[0]?.result)) throw Error("LibTV 未通过图片审核。");
    return;
  }
  const {processUuid}=await post(audit+"video/audit",{videoUrl:url,auditContentType:type==="video"?1:2});
  if (!processUuid) throw Error("LibTV 未返回素材审核编号。");
  for (let i=0;i<180;i++) {
    await delay(3000,undefined,{signal});
    const result=await post(audit+"video/auditResult",{processUuid});
    const status=Number(result.auditStatus ?? result.status ?? result.auditProcessStatus);
    if (status===1) return;
    if (status===2 || status===3) throw Error("LibTV 素材审核未通过或审核异常。");
  }
  throw Error("LibTV 素材审核超时。");
}

export async function uploadReference({bytes,mimeType,type,duration},owner,post,signal,cache) {
  const ext=formats[mimeType];
  if (!ext || !mimeType.startsWith(type+"/") || !bytes.length) throw Error("不支持的 LibTV 参考素材格式。");
  if (!/^[a-f0-9]{32}$/i.test(owner)) throw Error("请使用 LibTV 个人账户上传素材。");
  const digest=createHash("sha1").update(bytes).digest("hex");
  const path="upload-images/"+owner+"/"+digest+"."+ext;
  if (cache.has(path)) return cache.get(path);
  const body={path,contentType:mimeType};
  let ticket;
  if (bytes.length<=partSize) {
    ticket=await post(base+"4",body);
    await put(ticket.ossUrl,bytes,signal,mimeType);
  } else {
    const init=await post(base+"multipart/init/4",{...body,fileSize:bytes.length,partSize});
    if (!init.uploadId || init.parts?.length!==Math.ceil(bytes.length/partSize)) throw Error("LibTV 分片凭证不完整。");
    for (const [i,part] of init.parts.entries()) {
      if ((part.method || "PUT")!=="PUT" || part.partNumber!==i+1) throw Error("LibTV 分片顺序异常。");
      await put(part.url,bytes.subarray(i*partSize,(i+1)*partSize),signal);
    }
    ticket=await post(base+"multipart/complete/4",{path,uploadId:init.uploadId});
  }
  const url=new URL(ticket.cdnUrl);
  if (url.origin!=="https://libtv-res.liblib.art" || url.pathname!=="/"+path || url.username || url.password)
    throw Error("LibTV 未确认上传素材地址。");
  await verify(url.href,type,post,signal);
  const ref={url:url.href,type,duration};
  cache.set(path,ref);
  return ref;
}
