// The image node previews the same signed revision that the video task consumes.
export function isTailDenoiseNode(node) {
  return node?.type === "image" && node.id === "tail-denoise-" + node.home;
}
