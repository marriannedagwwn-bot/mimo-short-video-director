import { NODE_DROP_SPECS, resolveNodeDropMime, validateNodeDropFiles } from "./storyboard-node-drop.js";

const NODE_FORMAT = "application/x-mimo-canvas-node";

// The browser only grants access to DataTransfer during the clipboard event.
// A screenshot can have file, HTML and text representations of the same image.
export function clipboardFiles(data) {
  const items = [...(data.items || [])].filter(item => item.kind === "file");
  const files = [...(data.files || [])];
  if (!files.length) {
    for (const item of items) {
      const file = item.getAsFile();
      if (!file) throw Error("无法读取剪贴板中的文件，请直接拖入文件。");
      files.push(file);
    }
  }
  if (!files.length) {
    const text = data.getData("text/plain");
    if (text.trim()) files.push(new File([text], "补充文字", {type:"text/plain"}));
  }
  if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) throw Error("请粘贴文件，不能粘贴文件夹。");
  return files.map(file => {
    const kind = resolveNodeDropMime(file, NODE_DROP_SPECS.text) ? "text" : "video";
    const result = validateNodeDropFiles([file], kind);
    if (!result.ok) {
      throw Error(kind === "text" ? result.error : "画布支持粘贴 PNG、JPG、WebP 图片，MP4、MOV、WebM 视频，MP3、WAV、M4A、OGG、FLAC 音频和 TXT、MD 文字。");
    }
    if (!file.size) throw Error(`${file.name} 是空文件。`);
    return result.files[0];
  });
}

export async function readPastedMaterials(files, {readImage, readVideo, readAudio}) {
  const assets = [];
  for (const file of files) {
    if (file.type.startsWith("image/")) assets.push(await readImage(file));
    else if (file.type.startsWith("video/")) assets.push(await readVideo(file));
    else if (file.type.startsWith("audio/")) {
      if (typeof readAudio !== "function") throw Error("当前画布未启用参考音频读取。");
      assets.push(await readAudio(file));
    }
    else {
      const text = (await file.text()).replace(/\r\n?/g, "\n");
      if (!text.trim()) throw Error(`${file.name} 没有可粘贴的文字。`);
      assets.push({mediaType:"text", name:file.name, text});
    }
  }
  return assets;
}

export function mountCanvasClipboard(root, {copyNode, pasteNode, pasteFiles, reportError, enabled}) {
  const doc = root.ownerDocument;
  let copied;
  const accepts = event => {
    const target = event.target;
    return !event.defaultPrevented && event.clipboardData && enabled()
      && (target === doc.body || root.contains(target))
      && !target.closest("input,textarea,select,[contenteditable]");
  };
  function copy(event) {
    if (!accepts(event) || doc.getSelection()?.toString()) return;
    const node = copyNode();
    if (!node) return;
    // Keep large media in memory. Only this exact copy can reuse the snapshot.
    copied = {token:crypto.randomUUID(), node};
    event.clipboardData.setData(NODE_FORMAT, copied.token);
    event.clipboardData.setData("text/plain", node.type === "text" ? node.text : node.label);
    event.preventDefault();
  }
  async function paste(event) {
    if (!accepts(event)) return;
    try {
      const data = event.clipboardData;
      const token = data.getData(NODE_FORMAT);
      if (token) {
        event.preventDefault();
        if (token !== copied?.token) throw Error("请在当前画布中重新复制节点。");
        pasteNode(copied.node);
        return;
      }
      const files = clipboardFiles(data);
      if (!files.length) return;
      event.preventDefault();
      await pasteFiles(files);
    } catch (error) {
      event.preventDefault();
      if (enabled()) reportError(error.message || "粘贴失败，请重新复制素材。");
    }
  }
  doc.addEventListener("copy", copy);
  doc.addEventListener("paste", paste);
  return () => {
    doc.removeEventListener("copy", copy);
    doc.removeEventListener("paste", paste);
  };
}
