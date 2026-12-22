export const TEXT_NODE_MAX_BYTES = 512 * 1024;

export const NODE_DROP_SPECS = {
  image: {
    multiple: false,
    allowedMimes: ["image/png", "image/jpeg"],
    extToMime: {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg"
    },
    hint: "松开拖入 PNG / JPG 图片",
    typeError: "图片节点仅支持拖入 PNG、JPG 图片。",
    multipleError: "图片节点每次只能拖入 1 张 PNG 或 JPG 图片。"
  },
  text: {
    multiple: false,
    allowedMimes: ["text/plain", "text/markdown", "text/x-markdown"],
    extToMime: {
      ".txt": "text/plain",
      ".md": "text/markdown",
      ".markdown": "text/markdown"
    },
    maxBytes: TEXT_NODE_MAX_BYTES,
    hint: "松开拖入 TXT / MD 文本",
    typeError: "文字节点仅支持拖入 TXT、MD 文本文件。",
    multipleError: "文字节点每次只能拖入 1 个文本文件。",
    sizeError: "文本文件不能超过 512 KB。"
  },
  referenceAudio: {
    multiple: false,
    allowedMimes: [
      "audio/mpeg",
      "audio/mp4",
      "audio/wav",
      "audio/x-wav",
      "audio/ogg",
      "audio/flac"
    ],
    extToMime: {
      ".mp3": "audio/mpeg",
      ".m4a": "audio/mp4",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".flac": "audio/flac"
    },
    hint: "松开拖入 MP3 / WAV / M4A / OGG / FLAC 音频",
    typeError: "音频节点仅支持拖入 MP3、WAV、M4A、OGG 或 FLAC 音频文件。",
    multipleError: "音频节点每次只能拖入 1 个音频文件。"
  },
  video: {
    multiple: true,
    allowedMimes: [
      "image/png",
      "image/jpeg",
      "image/webp",
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "audio/mpeg",
      "audio/mp4",
      "audio/wav",
      "audio/x-wav",
      "audio/ogg",
      "audio/flac"
    ],
    extToMime: {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".mp4": "video/mp4",
      ".mov": "video/quicktime",
      ".webm": "video/webm",
      ".mp3": "audio/mpeg",
      ".m4a": "audio/mp4",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".flac": "audio/flac"
    },
    hint: "松开拖入参考素材（图片 / 视频 / 音频）",
    typeError: "视频节点仅支持拖入图片（PNG/JPG/WebP）、视频（MP4/MOV/WebM）或音频（MP3/M4A/WAV/OGG/FLAC）。"
  }
};

/**
 * Normalize a MIME type string by stripping parameters and mapping image/jpg -> image/jpeg.
 */
export function normalizeMime(raw) {
  const mime = String(raw || "").split(";", 1)[0].trim().toLowerCase();
  if (mime === "image/jpg") return "image/jpeg";
  if (mime === "audio/mp3") return "audio/mpeg";
  if (mime === "audio/m4a" || mime === "audio/x-m4a") return "audio/mp4";
  if (mime === "audio/wave") return "audio/wav";
  if (mime === "audio/x-flac") return "audio/flac";
  return mime;
}

/**
 * Resolve canonical allowed MIME type for a dropped file; falls back to extension only when type is empty.
 */
export function resolveNodeDropMime(file, spec) {
  if (!spec) return "";
  const mime = normalizeMime(file?.type);
  if (mime) return spec.allowedMimes.includes(mime) ? mime : "";
  const match = String(file?.name || "").toLowerCase().match(/\.[^.]+$/);
  return match ? spec.extToMime[match[0]] || "" : "";
}

/**
 * Return true when a DataTransfer represents dragged files rather than text/DOM drags.
 */
export function hasFileTransfer(dataTransfer) {
  if (!dataTransfer) return false;
  if ([...(dataTransfer.types || [])].includes("Files")) return true;
  if ([...(dataTransfer.items || [])].some(item => item?.kind === "file")) return true;
  return Number(dataTransfer.files?.length || 0) > 0;
}

/**
 * Inspect dragover DataTransfer items against the active node's drop specification.
 */
export function inspectNodeDropTransfer(dataTransfer, kind) {
  const spec = NODE_DROP_SPECS[kind];
  if (!spec) return { ok: false, reason: "" };
  const fileItems = [...(dataTransfer?.items || [])].filter(item => item?.kind === "file");
  if (fileItems.length) {
    if (!spec.multiple && fileItems.length > 1) return { ok: false, reason: spec.multipleError };
    for (const item of fileItems) {
      const mime = normalizeMime(item.type);
      if (mime && !spec.allowedMimes.includes(mime)) return { ok: false, reason: spec.typeError };
    }
  }
  return { ok: true, hint: spec.hint };
}

/**
 * Validate dropped files on drop against the active node's rules and normalize empty/alias MIMEs.
 */
export function validateNodeDropFiles(fileList, kind, { items } = {}) {
  const spec = NODE_DROP_SPECS[kind];
  if (!spec) return { ok: false, error: "当前节点不支持拖入素材。" };
  if ([...(items || [])].some(item => item?.kind === "file" && item.webkitGetAsEntry?.()?.isDirectory)) {
    return { ok: false, error: spec.typeError };
  }
  const rawFiles = [...(fileList || [])];
  if (!rawFiles.length) return { ok: false, error: spec.typeError };
  if (!spec.multiple && rawFiles.length > 1) return { ok: false, error: spec.multipleError };
  const files = [];
  for (const file of rawFiles) {
    const mime = resolveNodeDropMime(file, spec);
    if (!mime) return { ok: false, error: spec.typeError };
    if (spec.maxBytes && Number(file.size) > spec.maxBytes) return { ok: false, error: spec.sizeError };
    if (typeof File === "function" && file instanceof File && file.type !== mime) {
      files.push(new File([file], file.name, { type: mime, lastModified: file.lastModified }));
    } else {
      files.push(file);
    }
  }
  return { ok: true, files };
}

/**
 * Mount viewport drag-and-drop handling scoped to the currently selected canvas node.
 */
export function mountCanvasNodeDrop({ viewport, getTarget, onDrop, onReject }) {
  const notice = document.createElement("div");
  notice.className = "sc-drop-notice";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  notice.hidden = true;
  viewport.append(notice);

  let highlighted = null;

  function clear() {
    if (highlighted) {
      highlighted.classList.remove("sc-drop-target", "sc-drop-invalid");
      highlighted = null;
    }
    notice.hidden = true;
    notice.textContent = "";
    notice.classList.remove("sc-drop-notice-invalid");
  }

  function showFeedback(el, text, invalid) {
    if (highlighted && highlighted !== el) {
      highlighted.classList.remove("sc-drop-target", "sc-drop-invalid");
    }
    highlighted = el || null;
    if (highlighted) {
      highlighted.classList.add("sc-drop-target");
      highlighted.classList.toggle("sc-drop-invalid", Boolean(invalid));
    }
    notice.textContent = text || "";
    notice.classList.toggle("sc-drop-notice-invalid", Boolean(invalid));
    notice.hidden = !text;
  }

  function onDragOver(ev) {
    if (ev.target?.closest?.("#shotVideoUploadShortcut")) {
      clear();
      return;
    }
    if (!hasFileTransfer(ev.dataTransfer)) return;
    ev.preventDefault();
    const target = getTarget();
    if (!target) {
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
      clear();
      return;
    }
    if (target.disabledReason) {
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
      showFeedback(target.element, target.disabledReason, true);
      return;
    }
    const check = inspectNodeDropTransfer(ev.dataTransfer, target.kind);
    if (check.ok) {
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
      showFeedback(target.element, `拖入到「${target.title}」：${check.hint}`, false);
    } else {
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
      showFeedback(target.element, `「${target.title}」${check.reason}`, true);
    }
  }

  function onDragLeave(ev) {
    if (ev.relatedTarget && viewport.contains(ev.relatedTarget)) return;
    clear();
  }

  function onDropEvent(ev) {
    if (ev.target?.closest?.("#shotVideoUploadShortcut")) {
      clear();
      return;
    }
    if (!hasFileTransfer(ev.dataTransfer)) {
      clear();
      return;
    }
    ev.preventDefault();
    clear();
    const target = getTarget();
    if (!target) return;
    if (target.disabledReason) {
      onReject?.(target, target.disabledReason);
      return;
    }
    const result = validateNodeDropFiles(ev.dataTransfer?.files, target.kind, { items: ev.dataTransfer?.items });
    if (!result.ok) {
      onReject?.(target, result.error);
      return;
    }
    onDrop?.(target, result.files);
  }

  viewport.addEventListener("dragenter", onDragOver);
  viewport.addEventListener("dragover", onDragOver);
  viewport.addEventListener("dragleave", onDragLeave);
  viewport.addEventListener("drop", onDropEvent);
  if (typeof window !== "undefined") {
    window.addEventListener("dragend", clear);
    window.addEventListener("blur", clear);
  }

  return {
    clear,
    dispose() {
      clear();
      viewport.removeEventListener("dragenter", onDragOver);
      viewport.removeEventListener("dragover", onDragOver);
      viewport.removeEventListener("dragleave", onDragLeave);
      viewport.removeEventListener("drop", onDropEvent);
      if (typeof window !== "undefined") {
        window.removeEventListener("dragend", clear);
        window.removeEventListener("blur", clear);
      }
      notice.remove();
    }
  };
}
